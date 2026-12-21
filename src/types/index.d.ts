type Config = {
  /**
   * Donation Tracker URL
   * @example "https://tracker.rtain.jp"
   */
  trackerUrl: string;
  /** Donation Tracker ログインユーザ名 */
  username: string;
  /** Donation Tracker ログインパスワード */
  password: string;
  /** 監視対象のイベントID */
  eventId: number;
  /** チェック間隔(秒) */
  checkInterval: number;
  /**
   * 匿名ユーザーを表す名称
   * @example "(匿名)"
   */
  anonymousName: string;
};

/** Tracker API v2 のページ分割された一覧 */
type V2Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

/** Tracker API v2 の寄付（/api/v2/events/<id>/donations/unprocessed/ の要素） */
type V2Donation = {
  /** @example 'donation' */
  type: string;
  id: number;
  /** 匿名の寄付は '(Anonymous)' */
  donor_name?: string;
  domain: string;
  /** @example 'COMPLETED' */
  transactionstate: string;
  /** @example 'PENDING' */
  readstate: string;
  /** @example 'PENDING' */
  commentstate: string;
  amount: number;
  currency: string;
  /** @example '2025-12-29T16:19:34.589834+09:00' */
  timereceived: string;
  /** コメントを見る権限が無いと含まれない（そのときは承認しない） */
  comment?: string;
  commentlanguage: string;
  pinned: boolean;
};
