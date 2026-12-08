# Factory

Early work on a "factory": products that run themselves, each with its own AI team, and me reviewing what they send up.

![The factory floor](docs/floor.jpg)

<sub>The prototype's workers, tasks and numbers are made-up examples.</sub>

- `prototype/index.html`: a clickable mock of the factory floor. Workers, tasks, and numbers are examples; nothing is running behind it. Open the file in a browser.
- `tweets/`: the first working agent. A marketing agent that lives in Slack and drafts tweets in my voice.

## The tweets agent

Every top-level message in the `#tweets` channel starts a thread of work. I drop a rough idea, a link, or a transcript; the agent searches my past tweets for voice and to avoid repeats, then posts 3 to 5 drafts. Replies in the thread are feedback, and a check mark on a draft approves it. It never posts to X itself.

A top-level message of `ideas` (or `ideas <topic>`) makes it pick its own subjects. It can also do that once a day at `IDEAS_HOUR`.

```sh
cd tweets
npm install
cp .env.example .env    # fill in the Slack tokens and channel (COMPANY_NAME is optional)
npm start               # run the Slack agent
npm run try -- "idea"   # try it in the terminal without Slack
npm run ideas           # let it find its own subjects
```

It needs `ANTHROPIC_API_KEY` in the environment, a Slack app made from `tweets/slack-manifest.json`, and two files in the home folder: `~/writing-style.md` (voice guide) and `~/writing-corpus/tweets_all.json` (past tweets).

Thread history and approved drafts are kept in `tweets/data/`, which is not committed.
