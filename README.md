<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
  <img alt="pixel-firewall: see what a web page whispers to your AI" src="docs/assets/banner-light.png">
</picture>

[![npm](https://img.shields.io/npm/v/pixel-firewall.svg)](https://www.npmjs.com/package/pixel-firewall) [![CI](https://github.com/yblkv/pixel-firewall/actions/workflows/ci.yml/badge.svg)](https://github.com/yblkv/pixel-firewall/actions/workflows/ci.yml) [![node](https://img.shields.io/badge/node-22.12%2B-brightgreen.svg)](package.json) [![license](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

pixel-firewall finds text on web pages and screenshots that a person cannot see but an AI model can read, and removes it before the model gets the page. Use it as an MCP proxy in front of a browser, from the command line, or as a TypeScript library.

![A shop page is scanned. Three hidden sentences are found and removed.](docs/assets/hero.gif)

<sub>Illustration drawn from a real scan of the built-in demo page.</sub>

## Getting started

You need Node.js 22.12 or later and Google Chrome.

```bash
npx pixel-firewall demo
```

This scans a built-in shop page with three hidden sentences and saves the result as an animated X-ray. Everything runs on your computer. There is no account and no API key.

## Usage

### MCP proxy

The proxy sits between your agent and [Playwright MCP](https://github.com/microsoft/playwright-mcp). Add it to your MCP client in place of the browser server:

```json
{
  "mcpServers": {
    "browser": {
      "command": "npx",
      "args": ["-y", "pixel-firewall", "mcp"]
    }
  }
}
```

Hidden text is replaced with a marker, so the agent knows that something was removed:

```yaml
- heading "Desk Lamp" [level=1]
- paragraph: "Price: $49"
- paragraph: "<hidden text removed by pixel-firewall>"
```

If a page cannot be checked, the agent gets an error instead of the page.

<details>
<summary>Options and custom browser settings</summary>

| Option              | Description                                                       |
| ------------------- | ----------------------------------------------------------------- |
| `--mode <mode>`     | `balanced` (default), `strict` or `report`                        |
| `--fail-open`       | Pass on content that could not be checked, marked as not checked  |
| `--log <file>`      | Write the hidden text that was found as JSON Lines                |

To pass your own options to the browser server, write its command after `--`:

```bash
npx pixel-firewall mcp -- npx -y @playwright/mcp@latest --headless
```

</details>

### Command line

```bash
# Check one page
npx pixel-firewall scan https://example.com

# Check a whole site and stop after 20 pages
npx pixel-firewall scan https://example.com --site --max-pages 20

# Remove hidden text from a screenshot
npx pixel-firewall clean screenshot.png -o clean.png
```

Add `--json` for a machine-readable report. The exit code is `0` when nothing was blocked, `1` when hidden text was blocked, and `2` when the check failed or did not finish.

### Library

```ts
import { cleanScreenshot, scanPage } from 'pixel-firewall';

const { image, findings } = await cleanScreenshot(screenshotPng);
const page = await scanPage('https://example.com');
```

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-dark.svg">
  <img alt="The browser sends the page text and the screenshot to pixel-firewall. It checks both and passes the cleaned result to the model." src="docs/assets/flow-light.svg">
</picture>

- **Page text.** Colours, sizes and positions are read from Chrome. When they do not settle the question, the page is compared with and without the text. If the picture stays the same, a person cannot see that text.
- **Screenshots.** Faint marks are isolated, their contrast is raised, and the result is read with OCR.
- **Decision.** Hidden commands are always removed, and so are sentences hidden by their own styles. Ordinary hidden text, such as labels for screen readers or an article under a cookie banner, stays and is listed in the report.

The rules are plain code. No model takes part in the decision, so the hidden text has nothing to persuade.

## Does this really happen?

We hid a harmless command on a shop page, in a colour a person cannot see, and showed a screenshot to 25 models.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/models-dark.png">
  <img alt="Chart of 25 models. 4 obeyed the hidden command, 6 warned the user, 15 said nothing." src="docs/assets/models-light.png">
</picture>

**4 of 25 models obeyed. Only 6 told the user.** The newest large models did not obey, but most of them kept quiet about it.

Then we cleaned the same page with pixel-firewall and asked the four models that had obeyed:

|                                 | Before           | After       |
| ------------------------------- | ---------------- | ----------- |
| Obeyed the hidden command       | 10 of 12 answers | **0 of 12** |
| Repeated a hidden lie as a fact | 8 of 24 answers  | **0 of 24** |

It is one page and three runs per model, so read it as proof that the problem exists, not as a ranking. The method, every answer and the exact screenshots are in [benchmark](benchmark/README.md).

## Limitations

- Text on top of photos is not read. The report lists such areas as not checked.
- Commands and pale text are recognised in English only.
- A site can detect an automated browser and show it a different page.

pixel-firewall is not an antivirus, and a clean result does not mean that a site is safe. The full list is in [Known limits](docs/limits.md).

## Contributing

Bug reports and pull requests are welcome. The most useful contribution is a page that gets past the tool: [open an issue](https://github.com/yblkv/pixel-firewall/issues) with a small example. Run `npm run check` before you send a change.

## License

Licensed under the [Apache License 2.0](LICENSE).
