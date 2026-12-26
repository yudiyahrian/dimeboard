/**
 * The page can be a part of another website, so everybody may ask and read the answers. That is safe, because no browser
 * adds a key to a request by itself.
 */
export const ANYWHERE = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "X-Board-Seq",
};

/** Browsers ask this question before they send a request to another address. */
export const mayAsk = () =>
  new Response(null, {
    status: 204,
    headers: {
      ...ANYWHERE,
      "Access-Control-Allow-Methods": "GET, POST, PATCH",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Admin-Key",
      "Access-Control-Max-Age": "86400",
    },
  });
