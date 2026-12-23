# Crypto practice desk

A practice crypto trading desk that uses pretend Philippine pesos. Watch coins with peso prices, place practice buys and sells, follow profit or loss, keep a trade journal, and test five bot strategies on past prices.

**Practice only. Pretend pesos, no real money, not financial advice.** It never connects to an exchange or wallet, and no strategy or prediction here can promise a profit.

## Two ways to use it

**Website:** open `index.html` or the hosted page. The bot trades only while the page is open, and everything is saved in that browser.

**On your Windows PC:** the bot keeps trading with the page closed.

1. Install [Node.js](https://nodejs.org) (LTS) if you don't have it.
2. Double-click `start-bot.cmd`. The desk opens at `http://localhost:8787`.
3. Add a rule in the Bot tab and switch the bot on.
4. Keep the bot window open. Close it to stop the bot. It also stops while the PC sleeps, and carries on from the current price afterwards.

The website and the PC keep separate accounts. To move yours over, use "Save backup file" on the website, then "Load backup file" on the PC desk.

The PC account is in `data/account.json`, with the previous copy in `data/account.json.prev`. That folder is not uploaded to GitHub.

## Strategies

| Strategy | Buys | Sells |
|---|---|---|
| Buy the dip | After a set drop from the recent high | At the target gain or stop-loss |
| Follow the trend | When the short average crosses above the long one | When it falls below, or at the stop-loss |
| Fixed schedule | A set amount daily or weekly, up to a limit | Never; you decide |
| Grid | A portion at each lower step in a range | Each portion one step higher; optional stop below the range |
| Predict | When the estimated chance of a rise is high enough | After at least 24 hours, when the chance falls below 50%, or at the stop-loss |

**Predict** learns from about 90 days of hourly prices and volume. Its backtest checks each guess only against later prices, and compares the result with simple guessing. Trust that comparison: often the predictions are no better.

**Costs:** each new trade pays a fee (0.5%) and a small price slip (0.1%). Both are guesses you can change in the Account tab.

## For developers

- Plain HTML, CSS and JavaScript. No packages and no build step.
- `core.js` has the shared logic, `app.js` the page, `bot/server.js` the PC bot.
- Run the tests with `node --test`.
- Prices come from CoinGecko's free public API in PHP, about every 2 minutes, with waits and retries when it is busy.
- The PC bot listens on this computer only. Set `PORT` to use another port.
