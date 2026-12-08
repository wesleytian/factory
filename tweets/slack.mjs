// Connects the marketing agent to Slack. Every top-level message in #tweets starts a
// thread of work; replies in the thread are feedback; a check mark on a draft approves it.
// A top-level message "ideas" (or "ideas <topic>") makes the agent find its own subjects,
// and it does the same once a day at IDEAS_HOUR (local time, 0-23) if that is set.
import fs from "node:fs";
import bolt from "@slack/bolt";
import { runAgent, ideasPrompt, state, save } from "./agent.mjs";

const CHANNEL = process.env.TWEETS_CHANNEL;
const app = new bolt.App({ token: process.env.SLACK_BOT_TOKEN, appToken: process.env.SLACK_APP_TOKEN, socketMode: true });
const approvedFile = new URL("./data/approved.jsonl", import.meta.url);
const busy = new Map(); // one turn at a time per thread

// Queues one agent turn in a thread and posts its reply there.
function runTurn(client, thread, text, sourceTs) {
  const turn = (busy.get(thread) ?? Promise.resolve()).then(async () => {
    if (sourceTs) await client.reactions.add({ channel: CHANNEL, timestamp: sourceTs, name: "eyes" }).catch(() => {});
    try {
      const reply = await runAgent(thread, text, async (draft) => {
        const m = await client.chat.postMessage({ channel: CHANNEL, thread_ts: thread, text: draft });
        return m.ts;
      });
      if (reply) await client.chat.postMessage({ channel: CHANNEL, thread_ts: thread, text: reply });
    } catch (err) {
      console.error(err);
      await client.chat.postMessage({ channel: CHANNEL, thread_ts: thread, text: `Something went wrong on my side: ${err.message}` });
    }
  });
  busy.set(thread, turn);
  return turn;
}

app.event("message", async ({ event, client }) => {
  if (event.channel !== CHANNEL || event.subtype || event.bot_id || !event.text) return;
  const ideas = !event.thread_ts && event.text.trim().match(/^ideas\b[:\s]*(.*)$/is);
  runTurn(client, event.thread_ts ?? event.ts, ideas ? ideasPrompt(ideas[1]) : event.text, event.ts);
});

app.event("reaction_added", async ({ event, client }) => {
  const draft = state.drafts[event.item?.ts];
  if (event.reaction !== "white_check_mark" || !draft || draft.approved) return;
  draft.approved = new Date().toISOString();
  save();
  fs.appendFileSync(approvedFile, JSON.stringify({ text: draft.text, approved: draft.approved, thread: draft.thread }) + "\n");
  await client.chat.postMessage({ channel: CHANNEL, thread_ts: draft.thread, text: "Approved. Saved to your queue of tweets to post." });
});

await app.start();
await app.client.conversations.join({ channel: CHANNEL }).catch((e) => console.error("Could not join the channel:", e.message));
console.log("Marketing agent is listening in", CHANNEL);

// Once a day, start a thread of ideas without being asked.
const IDEAS_HOUR = process.env.IDEAS_HOUR === undefined || process.env.IDEAS_HOUR === "" ? null : Number(process.env.IDEAS_HOUR);
if (IDEAS_HOUR !== null) {
  const check = async () => {
    const now = new Date();
    const today = now.toLocaleDateString("en-CA");
    if (now.getHours() < IDEAS_HOUR || state.lastIdeas === today) return;
    state.lastIdeas = today;
    save();
    const m = await app.client.chat.postMessage({ channel: CHANNEL, text: `Ideas for ${now.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}` });
    await runTurn(app.client, m.ts, ideasPrompt());
  };
  setInterval(() => check().catch(console.error), 60_000);
  check().catch(console.error);
}
