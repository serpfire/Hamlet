// A session's own test runs ask the zone for no room, so a few agents that run whole suites at once starve every other
// test on the machine. Claude Code runs this file before each shell command of a session, and it refuses a whole suite.
const VALUED = /^(?:-c|-r|-t|--(?:config|configLoader|root|project|reporter|pool|testNamePattern|exclude|environment|testTimeout|hookTimeout|outputFile\S*|(?:max|min)Workers))$/;
const START = /^(?:(?:\w+=(?:"[^"]*"|'[^']*'|\S*)|env|time|command|nice(?: -n ?\d+)?|timeout(?: -\S+)* \S+)\s+)*/;

const WHY = "This runs a whole test suite, or a shard of one, and that starves every other test on this machine. Run only the test files that matter here, each by its name, one run at a time and with at most 4 workers. The harness runs the whole suites itself, where there is room.";

/** Whether a shell command starts a whole suite or a shard of one. A run that names a file, a folder or a list is none. */
export function wholeSuite(command: string): boolean {
  return command.replaceAll(/\\\n/g, " ").replaceAll(/(?:\d|&)?[<>]{1,2}(?:&\d|\s*[^\s;|&()]+)/g, " ").split(/&&|\|\||[;|&\n(){}]/).some((part) => {
    const words = part.trim().replace(START, "").split(/\s+/);
    if (/^(?:npm|pnpm|yarn)$/.test(words[0])) {
      const dashes = words.indexOf("--"), own = (dashes < 0 ? words : words.slice(0, dashes)).slice(1);
      const at = own.findIndex((w) => /^(?:exec|x|t|test|run|run-script)$/.test(w));
      if (at < 0) return false;
      if (/^(?:exec|x)$/.test(own[at])) return vitest(words.slice(words.indexOf(own[at]) + 1).filter((w) => w !== "--"));
      if (/^run/.test(own[at]) && !/^test(?::|$)/.test(own[at + 1] ?? "")) return false;
      return !named(dashes < 0 ? [] : words.slice(dashes + 1));
    }
    return vitest(words[0] === "npx" ? words.slice(1) : words);
  });
}

function vitest(words: readonly string[]): boolean {
  const at = words.findIndex((w, i) => !w.startsWith("-") && !/^--prefix$/.test(words[i - 1] ?? ""));
  if (at < 0 || !/(?:^|\/)vitest(?:\.mjs)?$/.test(words[at])) return /(?:^|\/)node$/.test(words[at] ?? "") && vitest(words.slice(at + 1));
  const rest = words.slice(at + 1);
  if (/^(?:list|related|bench|init)$/.test(rest[0] ?? "") || rest.some((w) => /^(?:--help|-h|--version|-v)$/.test(w))) return false;
  return !named(rest.filter((w, i) => !(i === 0 && /^(?:run|watch|dev)$/.test(w))));
}

const named = (args: readonly string[]): boolean =>
  !args.some((a) => /^--shard\b/.test(a)) && args.some((a, i) => /^--dir\b/.test(a) || (!a.startsWith("-") && !VALUED.test(args[i - 1] ?? "")));

if (import.meta.main) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  // Bash gives one command. context-mode's tools give code, or a list of commands.
  const { command, code, commands } = JSON.parse(input).tool_input ?? {};
  if ([command, code, ...(Array.isArray(commands) ? commands.map((c) => c?.command) : [])].some((c) => wholeSuite(String(c ?? ""))))
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: WHY } }));
}
