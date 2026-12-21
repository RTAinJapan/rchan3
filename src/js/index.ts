import axios from 'axios';
import { wrapper } from 'axios-cookiejar-support';
import { CookieJar } from 'tough-cookie';
import * as cheerio from 'cheerio';

const jar = new CookieJar();
const client = wrapper(axios.create({ jar }));

let config: Config;

/** v2 が匿名の寄付者名として返す値 */
const V2_ANONYMOUS_NAME = '(Anonymous)';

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
 * Tracker API v2 の一覧応答から要素を取り出す（ページ分割されていてもいなくても受け付ける）
 */
const listOf = <T>(data: T[] | V2Page<T>): T[] => {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.results)) return data.results;
  throw new Error('なんか変です');
};

/**
 * 匿名の寄付か。v2 は匿名の寄付者名を "(Anonymous)" で返すので、
 * 設定値（v1 時代の "(匿名)" など）と併せて判定する
 */
const isAnonymous = (donorName: string | undefined): boolean => donorName === config.anonymousName || donorName === V2_ANONYMOUS_NAME;

const checkAndApprove = async () => {
  // v2 の未処理寄付（コメントの審査待ち・読み上げ判断待ち）。イベントで絞るには入れ子のパスを使う
  const checkUrl = `${config.trackerUrl}/api/v2/events/${config.eventId}/donations/unprocessed/`;
  console.log(`GET ${checkUrl}`);
  const res1 = listOf((await client.get<V2Donation[] | V2Page<V2Donation>>(checkUrl, { headers: { Accept: 'application/json' } })).data);
  console.log(`レスポンス件数：${res1.length}`);
  // console.log(JSON.stringify(res1, null, '  '));

  for (const item of res1) {
    if (isAnonymous(item.donor_name) && item.comment === '' && item.commentstate === 'PENDING') {
      await approveComment(item.id);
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
 * v2 の approve_comment はコメントを承認済み・読み上げ対象外（readstate=IGNORED）にする
 * （v1 の edit で commentstate=APPROVED / readstate=IGNORED を送っていたのと同じ結果）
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

(() => {
  void main();
})();
