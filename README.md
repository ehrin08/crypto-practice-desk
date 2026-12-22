# Crypto practice desk

A practice crypto trading desk that uses pretend Philippine pesos. Watch coins with peso prices, place practice buys and sells, follow profit or loss, keep a trade journal, and try a rule-based practice bot with a 30 or 90 day backtest.

**Practice only. Pretend pesos, no real money, not financial advice.** It never connects to an exchange or wallet.

- Plain HTML, CSS and JavaScript. No server, no build step.
- Prices come from CoinGecko's free public API in PHP, refreshed about every 2 minutes, with waits and retries when CoinGecko is busy.
- Everything is saved in the visitor's own browser (localStorage). Use "Save backup file" and "Load backup file" to move an account to another device.
