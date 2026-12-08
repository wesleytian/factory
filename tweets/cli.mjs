// Try the agent without Slack: node cli.mjs "your idea"
// Or let it find its own subjects: node cli.mjs --ideas [topic]
import { runAgent, ideasPrompt } from "./agent.mjs";
const args = process.argv.slice(2);
const idea = args[0] === "--ideas" ? ideasPrompt(args.slice(1).join(" ")) : args.join(" ");
if (!idea) throw new Error('Usage: node cli.mjs "your idea" | node cli.mjs --ideas [topic]');
let n = 0;
const reply = await runAgent("cli-" + Date.now(), idea, async (text) => {
  console.log(`\n--- Draft ${++n} (${text.length} chars)\n${text}`);
  return "cli-draft-" + Date.now() + "-" + n;
});
console.log("\n=== Agent\n" + reply);
