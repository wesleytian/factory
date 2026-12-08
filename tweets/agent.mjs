// The marketing agent: one conversation per Slack thread. It reads Wesley's past
// tweets for voice, then posts tweet drafts and revises them from his feedback.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

const client = new Anthropic();
const HOME = os.homedir();

// Voice: only the parts of the style guide that apply to tweets.
const guide = fs.readFileSync(path.join(HOME, "writing-style.md"), "utf8");
const WANTED = ["The Core Voice", "Thinking / Argument Style", "Twitter / X Register", "Topics / Vocabulary", "What Wesley Does NOT Do"];
const voice = guide
  .split(/\n(?=## )/)
  .filter((s) => WANTED.some((w) => s.startsWith("## " + w)))
  .join("\n\n");

const tweets = JSON.parse(fs.readFileSync(path.join(HOME, "writing-corpus/tweets_all.json"), "utf8"));
const STOP = new Set("the a an and or but of to in on for with is are was were be it this that i you my me we they at as so if not do just".split(" "));
const words = (s) => s.toLowerCase().match(/[a-z0-9']{3,}/g)?.filter((w) => !STOP.has(w)) ?? [];

function searchTweets(query, includeReplies) {
  const q = [...new Set(words(query))];
  return tweets
    .filter((t) => (includeReplies || !t.reply) && t.text.length > 40)
    .map((t) => {
      const text = t.text.toLowerCase();
      return { t, score: q.filter((w) => text.includes(w)).length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.t.date.localeCompare(a.t.date))
    .slice(0, 12)
    .map((x) => `[${x.t.date.slice(0, 10)}${x.t.reply ? " · reply" : ""}] ${x.t.text}`);
}

// The company the agent works for. Set COMPANY_NAME in .env; without it the prompt just says "his company".
const COMPANY = process.env.COMPANY_NAME;

const SYSTEM = `You are the marketing agent at ${COMPANY ? COMPANY + ", " : ""}Wesley Tian's company. You work inside Slack. Each thread is one piece of work: Wesley drops a rough idea, a link or a transcript, and you turn it into tweets he can post from his own account (@wesleytian).

How a thread goes:
- Before drafting, search his past tweets on the topic. Use them to match his voice and to avoid repeating something he has already said. If he gave a link, read it.
- Post drafts with the post_drafts tool: usually 3 to 5, each taking a different angle, not rewordings of one another. Each is a single tweet of at most 280 characters unless he asks for a thread.
- After posting, reply with one or two short lines: which draft you would pick and why. No preamble and no recap of the drafts.
- Some threads start with an automatic message instead of an idea from him. Then you choose the subjects yourself, following that message.
- When he replies with feedback, revise and post new drafts the same way. Post only what changed; do not repost drafts he did not comment on.
- He approves a draft by adding a check mark to it. You do not post to X; he does.

The drafts must sound like he wrote them. A draft that reads like marketing copy or like an AI wrote it is a failure, even if the idea is good. If his idea is too thin to make a good tweet, say what is missing in one line and ask instead of padding it out.

Your Slack replies are plain text, short and direct. Slack does not render Markdown headings or tables.

His voice, from his own style guide:

${voice}`;

const stateFile = new URL("./data/state.json", import.meta.url);
export const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { threads: {}, drafts: {} };
export const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));

// The message that starts a thread when Wesley has given no idea: the agent finds its own
// topics. General content only, nothing about the company or its products.
export function ideasPrompt(topic = "") {
  const recent = Object.values(state.drafts).slice(-40).map((d) => "- " + d.text.replace(/\n+/g, " / ")).join("\n");
  return `[Sent automatically. Wesley has not given an idea for this thread.]

Come up with 5 tweets for Wesley yourself${topic ? ` on this topic: ${topic}` : ""}. These are general tweets for his own account. Do not mention ${COMPANY ?? "his company"} or promote any product.

Where to find them:
- What happened this week in the areas he tweets about. Search the web, then write his take on it, not a summary of the news.
- His recurring stances from the style guide, applied to something current.
- Old tweets of his that are worth saying again from a new angle. Search his tweets to find them.

Rules for this kind of thread:
- Each draft is an opinion or an observation. Do not invent anything about his life: no made-up conversations, trips, purchases, meetings or numbers. A personal detail is allowed only if it appears in his past tweets.
- Check any news fact you rely on, and do not rely on one you could not confirm.
- The 5 drafts cover 5 different subjects.
- Do not ask him for an idea. If a subject is too thin, pick another.
- In your reply after posting, give one line per draft saying what it is based on (the news item or the old tweet), then your pick.
${recent ? `\nDrafts already written recently. Do not repeat their subjects:\n${recent}` : ""}`;
}

// Runs one turn in a thread. postDraft(text) must post the draft and return an id for it.
export async function runAgent(threadId, userText, postDraft) {
  const history = (state.threads[threadId] ??= []);
  const posted = [];

  const tools = [
    betaZodTool({
      name: "search_my_tweets",
      description: "Search Wesley's past tweets (2019 to 2026) by keywords. Returns up to 12 matches with dates, best match first. Call it with a few different keyword sets to cover a topic.",
      inputSchema: z.object({
        query: z.string().describe("Keywords, e.g. 'startups fundraising investors'"),
        include_replies: z.boolean().optional().describe("Also search his replies to other people. Default false."),
      }),
      run: async (input) => searchTweets(input.query, input.include_replies).join("\n\n") || "No matching tweets.",
    }),
    betaZodTool({
      name: "post_drafts",
      description: "Post tweet drafts into the Slack thread, one message per draft, so Wesley can approve or comment on each.",
      inputSchema: z.object({ drafts: z.array(z.string()).describe("The full text of each tweet, exactly as it would be posted") }),
      run: async (input) => {
        for (const text of input.drafts) {
          const id = await postDraft(text);
          state.drafts[id] = { text, thread: threadId };
          posted.push(text);
        }
        save();
        return `Posted ${input.drafts.length} drafts.`;
      },
    }),
    { type: "web_fetch_20260209", name: "web_fetch", max_uses: 3 },
    { type: "web_search_20260209", name: "web_search", max_uses: 3 },
  ];

  const final = await client.beta.messages.toolRunner({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    tools,
    messages: [...history, { role: "user", content: userText }],
  });

  const reply =
    final.stop_reason === "refusal"
      ? "I can't help with this one."
      : final.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();

  // Keep the thread as plain text so it can be replayed on the next turn.
  const record = [posted.length ? "Drafts I posted:\n" + posted.map((d, i) => `${i + 1}. ${d}`).join("\n") : "", reply].filter(Boolean).join("\n\n");
  history.push({ role: "user", content: userText }, { role: "assistant", content: record || "(no reply)" });
  save();
  return reply;
}
