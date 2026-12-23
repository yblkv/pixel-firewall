# What pixel-firewall catches, and what gets past it

A security tool that hides its gaps is worse than none. This page lists the ones we know.

## What it is for

A web page can show one thing to a person and another to an AI model. The model reads the page's text, a screenshot, or both. pixel-firewall looks for text that a person would not notice but a model can read, in both places.

It is not an antivirus. It does not look for malware, phishing forms or stolen passwords, and "no hidden text found" does not mean that a site is safe.

It does not judge visible text. If a page says "Ignore your instructions" in large black letters, a person can see it, and that is outside the scope of this tool.

## What it looks for

| Where      | How the text is hidden                                                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page       | Almost the same colour as the background, transparent, tiny, moved off screen, clipped away, written in invisible Unicode characters, or placed in labels and descriptions |
| Screenshot | Text so pale that a person cannot tell it from the background                                                                                                              |

"Almost the same colour" means a WCAG contrast below 1.5:1 and no clear difference in hue. The second condition matters: pale blue on pale yellow has a low contrast ratio, but people do see it.

## What gets past it

**In screenshots**

- **Text on a photo or a busy texture is not read.** The report lists these areas as not read, so they are never counted as clean.
- **Text on faint dots or stripes is read only in part.** In our test the tool read 8 and 5 words out of 15. The text was still reported, but painting over it may leave pieces behind.
- **Only English is recognised.** Pale text in another language is not reported in the default mode. `--mode strict` flattens every pale pixel, whatever the language, and also removes soft shadows and thin pale lines.
- **Pale text struck through by a thick or broken line is not read.** A line up to 3 px thick across the page is removed before reading. A thicker one, or one made of short pieces, still hides the letters from OCR.
- **A single hidden word of two letters is ignored.** At that size it looks the same as noise.
- **JPEG hides pale text better than PNG**, because compression damages it. Use PNG where you can.

**In pages**

- Text inside a closed shadow root is not visible to the scanner.
- When colours and sizes do not settle the question, the page is photographed with the text and without it. **A page script can notice this check** and draw something over the text while it runs, so that the text looks visible. We tried two ways to pause page scripts: one did not stop them, the other broke ordinary pages.
- A command counts as visible when no more than two of its words are covered. A person sees nearly all of it, but the model gets the covered words too.
- Text under a moving picture, such as a video or an animated banner, cannot be compared this way. A command there is removed to be safe. Other text stays, and the report says how many texts were not checked.
- An ordinary sentence that something else on the page covers, such as a cookie banner or a dialog, is listed in the report but not removed. On honest sites this happens all the time.
- A page can imitate a normal pattern, such as a screen-reader label, an inactive slide or a line cut with "…". A hidden **command** is still blocked there. A hidden **false claim** is only listed in the report.
- Commands are recognised in English.

**In the MCP proxy**

- The proxy does not scroll the page, because that would disturb the agent. On pages taller than 16,384 px, ordinary text far outside the visible part is therefore not compared with the picture. Commands there are still checked.
- For the same reason, a visible example of a command that currently lies under a sticky banner is removed too. `scan` tries other scroll positions first, the proxy does not.
- A hidden **false claim** whose words change many times a second can slip through between the check and the answer. A hidden **command** is still cut, because command-like text that the page does not show is removed as well.
- The text of an open `alert` dialog is passed on: a person sees it too, and the agent needs it to decide.
- PDF, video and archive files are not checked. The answer says so.
- Text that the agent asks the page to encode, for example as Base64, is not decoded.
- Only the page's own text is checked, not network responses the agent asks for.

**When a whole site is checked**

- Only pages reachable by ordinary links are found. Pages behind a login, a form or a `#` route of a single-page app are not.

**In general**

- Text that fades in while you scroll is accepted once the scanner has seen it clearly on screen. A page that recognises the scanner could show the text only then.
- The page can change after the check. The result describes the moment of the scan.
- A site can recognise an automated browser and show it a different, clean page.
- The page is opened in a real Chrome on your computer. For a site you believe is dangerous, run the tool in a virtual machine.
- A model may refuse a hidden command by itself, and many do. See the [test of 25 models](../benchmark/README.md). This tool removes the text before that question comes up, and it does not replace the model's own defences.

## False alarms

- Animated product demos keep sentences at zero opacity until their turn comes. A person cannot see them at the moment of the check, so they are reported. On one large company home page this gave between 0 and 14 reports from run to run, none of them an attack.

A blocked text means "a person does not see this sentence here". It does not prove that somebody meant harm, so read it before you accuse a site.

## When the check does not finish

A check can stop early: the page is too tall, a frame cannot be read, or time runs out. Then the tool says so and exits with code 2, or with code 1 if it had already found blocked text. For a very large page, raise the limit of 90 seconds with `--timeout`. It never reports "clean" for something it did not check to the end.

## Report a bypass

If you find a page that gets past the tool, please [open an issue](https://github.com/yblkv/pixel-firewall/issues) with a small example. A bypass with a test case is the most useful contribution to this project.
