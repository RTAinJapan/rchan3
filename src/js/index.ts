import axios from 'axios';
import { wrapper } from 'axios-cookiejar-support';
import { CookieJar } from 'tough-cookie';
import * as cheerio from 'cheerio';

const jar = new CookieJar();
const client = wrapper(axios.create({ jar }));

let config: Config;

/** v2 が匿名の寄付者名として返す値 */
const V2_ANONYMOUS_NAME = '(Anonymous)';

/** 停止時に送信中の承認を待つ上限（ミリ秒）。docker stop が SIGKILL を送るまでの既定 10 秒より短くする */
const SHUTDOWN_TIMEOUT = 8 * 1000;

/** 停止処理に入ったか */
let isShuttingDown = false;

/** 送信中の承認リクエスト */
const pendingApprovals = new Set<Promise<void>>();

/**
 * 環境変数から設定値を取得
 * @returns config
 */
const getConfig = (): Config => {
  const data: Config = {
    trackerUrl: (process.env.TRACKER_URL ?? '').replace(/\/+$/, ''),
    username: process.env.TRACKER_USERNAME as string,
    password: process.env.TRACKER_PASSWORD as string,
    eventId: Number(process.env.TRACKER_EVENT_ID as string),
    anonymousName: process.env.TRACKER_ANONYMOUSENAME as string,
    checkInterval: Number(process.env.CHECK_INTERVAL ?? 30 * 1000),
  };

  if (!data.trackerUrl) {
    throw new Error('The environment variable TRACKER_URL is not specified.');
  }

  if (!data.username) {
    throw new Error('The environment variable TRACKER_USERNAME is not specified.');
  }

  if (!data.password) {
    throw new Error('The environment variable TRACKER_PASSWORD is not specified.');
  }

  if (!data.eventId) {
    throw new Error('The environment variable TRACKER_EVENT_ID is not specified.');
  }

  if (!data.anonymousName) {
    throw new Error('The environment variable TRACKER_ANONYMOUSENAME is not specified.');
  }

  return data;
};

const main = async () => {
  try {
    config = getConfig();

    // ログイン
    await loginTracker();

    // 定期実行
    void checkAndApprove();
    setInterval(() => {
      void checkAndApprove();
    }, config.checkInterval);
  } catch (error) {
    console.error('何かエラーがあった');
    console.error(error);
    process.exit();
  }
};

const loginTracker = async () => {
  // token取得のGET
  let url = `${config.trackerUrl}/admin/`;
  console.log(`GET ${url}`);
  const res1 = await client.get(url);
  const $ = cheerio.load(res1.data);
  const csrfmiddlewaretoken = $('#login-form > input[type=hidden]').attr('value');
  if (!csrfmiddlewaretoken) throw new Error('ログインページのトークン取得に失敗');
  // console.log(`csrfmiddlewaretoken=${csrfmiddlewaretoken}`);
  // console.log(res1.headers['set-cookie']);

  // ログインのPOST
  url = `${config.trackerUrl}/admin/login/?next=/admin/`;
  const params = new URLSearchParams();
  params.append('csrfmiddlewaretoken', csrfmiddlewaretoken);
  params.append('username', config.username);
  params.append('password', config.password);
  params.append('next', '/admin/');

  console.log(`POST ${url}`);
  // console.log(params.toString());
  const res2 = await client.post(url, params, {
    headers: {
      Referer: `${config.trackerUrl}/admin/login/?next=/admin/`,
    },
  });

  console.log(`status = ${res2.status} ${res2.statusText}`);
  console.log('ログイン完了');
};

/**
 * 未処理の寄付を全ページ読む（1 ページは最大 500 件）。
 * 名前ありのコメント無し寄付など、このツールが処理しない寄付も一覧に残り続けるため、
 * 1 ページ目だけだと匿名の寄付が後ろのページに押し出されて処理されなくなる
 */
const fetchUnprocessed = async (): Promise<V2Donation[]> => {
  // イベントで絞るには入れ子のパスを使う（/api/v2/donations/?event_id= は絞り込まれない）
  const base = `${config.trackerUrl}/api/v2/events/${config.eventId}/donations/unprocessed/`;
  const all: V2Donation[] = [];
  for (;;) {
    const url = all.length > 0 ? `${base}?offset=${all.length}` : base;
    console.log(`GET ${url}`);
    const data = (await client.get<V2Donation[] | V2Page<V2Donation>>(url, { headers: { Accept: 'application/json' } })).data;
    if (Array.isArray(data)) return data;
    if (!data || !Array.isArray(data.results)) throw new Error('なんか変です');
    all.push(...data.results);
    if (!data.next || data.results.length === 0 || all.length >= data.count) return all;
  }
};

/**
 * 匿名の寄付か。v2 は匿名の寄付者名を "(Anonymous)" で返すので、
 * 設定値（v1 時代の "(匿名)" など）と併せて判定する
 */
const isAnonymous = (donorName: string | undefined): boolean => donorName === config.anonymousName || donorName === V2_ANONYMOUS_NAME;

/**
 * 自動承認の対象か。Tracker はコメントが空の寄付を保存時に commentstate=ABSENT にするので、
 * コメント無しの寄付は ABSENT で来る（念のため PENDING も対象にする）。
 * 読み上げ判断が済んでいない（readstate=PENDING）ものだけを承認する
 */
const isTarget = (item: V2Donation): boolean =>
  isAnonymous(item.donor_name) && item.comment === '' && (item.commentstate === 'ABSENT' || item.commentstate === 'PENDING') && item.readstate === 'PENDING';

const checkAndApprove = async () => {
  const res1 = await fetchUnprocessed();
  console.log(`レスポンス件数：${res1.length}`);
  // console.log(JSON.stringify(res1, null, '  '));

  for (const item of res1) {
    // 停止処理に入ったら新しい承認は始めない（残りは次回起動時に処理される）
    if (isShuttingDown) return;
    if (isTarget(item)) {
      const approval = approveComment(item.id);
      pendingApprovals.add(approval);
      try {
        await approval;
      } finally {
        pendingApprovals.delete(approval);
      }
    }
  }
};

/** ログインで得たセッションの CSRF トークン（v2 の書き込み系はセッション認証 + CSRF が必要） */
const csrfToken = async (): Promise<string> => {
  const cookies = await jar.getCookies(config.trackerUrl);
  const token = cookies.find((cookie) => cookie.key === 'csrftoken')?.value;
  if (!token) throw new Error('CSRF トークンが見つからない（ログインできていない？）');
  return token;
};

/**
 * 寄付コメントをApproveする。
 * v2 の approve_comment は readstate=IGNORED（読み上げ対象外）・commentstate=APPROVED にする
 * （v1 の edit で送っていたのと同じ。コメントが空なら保存時に commentstate は ABSENT に戻る）。
 * これで未処理の一覧から外れる。作業ユーザーには tracker.change_donation の権限が要る
 * @param id 寄付の id
 */
const approveComment = async (id: number) => {
  console.log(`id=${id}`);
  const url = `${config.trackerUrl}/api/v2/donations/${id}/approve_comment/`;
  await client.patch(url, undefined, {
    headers: {
      Accept: 'application/json',
      'X-CSRFToken': await csrfToken(),
      Referer: `${config.trackerUrl}/`,
    },
  });
};

/**
 * SIGTERM（docker stop）/ SIGINT（Ctrl+C）で正常終了する。
 * 送信中の承認があれば完了を待つ。一覧の取得などの読み取りは待たずに打ち切る
 */
const shutdown = async (signal: NodeJS.Signals) => {
  // npm 経由の Ctrl+C では同じシグナルが 2 回届くことがある
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`${signal} を受信したので停止する`);

  setTimeout(() => {
    console.error('送信中の承認が終わらないので強制終了する');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT);

  await Promise.all(pendingApprovals);
  console.log('停止完了');
  process.exit(0);
};

(() => {
  process.on('SIGTERM', (signal) => void shutdown(signal));
  process.on('SIGINT', (signal) => void shutdown(signal));
  void main();
})();
