/**
 * The page can be part of another website, and programs can run in a browser as well. So everybody may ask and read the
 * answers. That is safe, because no browser adds a key to a request by itself.
 */
export const ANYWHERE = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Date, X-Board-Seq, PAYMENT-REQUIRED, PAYMENT-RESPONSE",
};

/** Browsers ask this question before they send a request to another address. */
export const mayAsk = () =>
  new Response(null, {
    status: 204,
    headers: {
      ...ANYWHERE,
      "Access-Control-Allow-Methods": "GET, POST, PATCH",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, PAYMENT-SIGNATURE, X-Admin-Key",
      "Access-Control-Max-Age": "86400",
    },
  });
