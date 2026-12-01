# token-speed

A unified Hermes plugin: Telegram decode speed in its runtime footer, and an estimated live decode-speed chip in the Hermes Desktop status bar.

## What it shows

- **Telegram:** appends `· NN tok/s` to the existing runtime footer. The rate is measured from first streamed chunk to API response end and is not added to the stored assistant reply.
- **Desktop:** shows a compact status-bar chip (`⚡ NN t/s`) during generation. It estimates speed from streamed visible text and calibrates characters per token from session usage when available. It is an estimate, not an authoritative token count. The desktop portion does not rewrite conversation text.

## Install

Install the repository from the Hermes plugin UI/CLI and select the relevant targets. The Desktop half must be installed/enabled on the machine running Hermes Desktop; a copy on a remote gateway host is not visible to a local Desktop client.

For a local Desktop plugin installation, the desktop entrypoint is `desktop/plugin.js` and requires Hermes Desktop's plugin SDK.

## Development tests

```sh
node --test desktop/__tests__/rate.test.js
node --check desktop/plugin.js
node --check desktop/rate.js
```

The Desktop renderer itself must be smoke-tested in Hermes Desktop after installation and reload. Unit tests do not prove the status bar rendered.
