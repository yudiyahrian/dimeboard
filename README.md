# Dimeboard

One million pixels, ten cents each. Draw something on the board, buy the pixels it is made of, and repaint them as often as you like.

![A yellow duck made of round pixels on a blue board full of holes. A receipt next to it lists the price of every color, with a title, a link and the button "Buy for 17 coins"](docs/drawing.webp)

The board belongs to the [arcade on yudiya.my.id](https://www.yudiya.my.id/arcade). Visitors pay with the coins that they win there, and one coin buys ten pixels. It can also take test USDC from a crypto wallet. Nobody pays real money.

- **Draw right on the board**, write a text, or drop a picture on it. As soon as you buy, everybody who is looking sees it.
- **Your pixels stay yours.** Repainting is free, and you need no account for it.
- **Pay with coins from the arcade.** Every new visitor has three. If they are not enough, the drawing waits until you come back with more.
- **Or pay with a crypto wallet** in test USDC on Base Sepolia. You sign once, and there is no fee.
- **Programs can buy pixels too.** The board speaks [x402](https://github.com/x402-foundation/x402), an open standard for paying over the web.
- **The owner of the site decides what stays**, with a page to cover and remove drawings.

![The whole board from far away, with a collection of small and large drawings in the middle and a lot of free space around them](docs/board.webp)

## How it works

- **One room for everybody.** The whole board lives in one [Durable Object](https://developers.cloudflare.com/durable-objects/), a small server with its own database. All orders arrive there one after another, so two people can never buy the same pixel.
- **A million pixels are one picture.** The graphics chip gets the board as a picture of 1,000 × 1,000 pixels, and a small program on it (a shader) turns that into cardboard with holes and coins. If somebody buys a drawing, only the piece around it is sent to the chip again.
- **Nobody misses a change.** You get the board once, and after that only what changes. Every change has a number. If one is missing, because your phone was in a tunnel, the page notices and loads the board again.
- **No money gets lost.** Before any money moves, the server writes down what the payment is for and keeps the pixels for the buyer. If the payment service then breaks off, the server looks on the network itself whether the money has arrived. It only gives the pixels back once the payment cannot happen any more.
- **It is a page of another website.** The portfolio passes on the page `/dimeboard` from the server. That way the page can see the coins, because browsers only show them to the website that they belong to. Orders and news go straight from the browser to the server.
- **Coins are a game, not money.** They are only written down in the browser, so somebody clever can make some up. That is why the server lets everybody spend 100 coins a day at most, and 300 from one internet connection.
- **No accounts.** Your browser makes up a secret key, and the server only keeps a fingerprint of it. If you have paid with a wallet, you can sign a free message with it in another browser and repaint your pixels there as well.

| Folder | What is in it |
| ------ | ------------- |
| `app/` | The page, with React and WebGL |
| `worker/` | The server |
| `shared/` | The rules that both of them use: prices, colors, orders |
| `scripts/` | Draws the sample board |
| `tests/` | Tests for all of it |

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer.

```sh
npm install
npm run dev
```

Then open http://localhost:8787. On this address, you have three coins that have nothing to do with the arcade. For the rest, copy `.dev.vars.example` to `.dev.vars`, fill it in, and start again:

| Setting | What it is for |
| ------- | -------------- |
| `PAY_TO` | The address of your wallet, which gets the test USDC. Without it, the board only takes coins. |
| `ADMIN_KEY` | The password of the page `/dimeboard/admin`, with 16 characters or more. Without it, there is no such page. |

Test USDC is free: choose Base Sepolia at [faucet.circle.com](https://faucet.circle.com) and enter the address of your wallet.

`npm test` runs the tests. The server is tested in the same runtime that it uses online, with a payment service and a network that can be told to fail.

## Put it online

The free plan of [Cloudflare](https://dash.cloudflare.com/sign-up) is enough. It allows 100,000 requests a day, and one visit takes about 6.

1. In the Cloudflare dashboard, open **Workers & Pages**, select **Create application** and then **GitHub**, and choose this repository.
2. Keep the name `dimeboard`, because it also stands in `wrangler.jsonc`. Enter `npm run build` as the build command and `npx wrangler deploy` as the deploy command, and select **Save and Deploy**. From then on, every push to `main` updates the site.
3. Open the new Worker, go to **Settings**, and add `ADMIN_KEY` under **Variables and Secrets**. If you want to take test USDC, add `PAY_TO` as well. Choose the type **Secret**, because other variables are removed with the next update. Then select **Deploy**.
4. Open `/dimeboard/admin` on your new address and enter the key. If you don't want to start with an empty board, select **Place the sample drawings**.

You can also do it from your computer: `npx wrangler login`, then `npm run deploy`, and `npx wrangler secret put` for each of the two settings.

## Make it a part of your website

1. Enter the address of your website as `SITE` in `wrangler.jsonc`. Links to drawings then begin with it.
2. Let your website pass on everything under `/dimeboard` to the server. With Next.js, that is one rule in `next.config.js`:

   ```js
   async rewrites() {
     return [{ source: "/dimeboard/:path*", destination: "https://dimeboard.YOUR-NAME.workers.dev/dimeboard/:path*" }];
   }
   ```

3. Give your visitors coins. The board reads and changes the number `coins` in the entry `yudiya-arcade` of the browser's `localStorage`, for example `{"coins": 12}`. If somebody has too few, it sends them to the page `/arcade` of your website. All of this is in `app/state/purse.ts` and `app/where.ts`.

## Buy pixels from a program

`GET /dimeboard/api` lists the colors and prices. This example uses `@x402/fetch`, `@x402/evm` and `viem`, and a wallet that has some test USDC:

```js
import { ExactEvmScheme } from "@x402/evm";
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { privateKeyToAccount } from "viem/accounts";

const wallet = privateKeyToAccount(process.env.PRIVATE_KEY);
const payingFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:84532", client: new ExactEvmScheme(wallet) }],
});

const answer = await payingFetch(process.env.BOARD + "/dimeboard/api/paint", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ title: "Bought by a program", pixels: [[412, 87, 6], [413, 87, 6]] }),
});
console.log(await answer.json());
```

A pixel is `[x, y, color]`. Without a payment, the answer has the status 402 and says what the order costs. To repaint these pixels later, send a secret of 43 letters of your own as `Authorization: Bearer` with every request.

## Real money

The board only knows the test network of Base on purpose (`shared/network.ts`). Before you change that, ask somebody who knows the law where you live. In Indonesia, for example, crypto is not a legal way to pay.

## Built with

[React](https://react.dev), [Vite](https://vite.dev), [viem](https://viem.sh), [x402](https://github.com/x402-foundation/x402) and [Cloudflare Workers](https://workers.cloudflare.com). The typeface is [National Park](https://github.com/benhoepner/National-Park), under the [Open Font License](https://openfontlicense.org).
