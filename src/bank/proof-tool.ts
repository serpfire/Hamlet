// The tool with which a reviewer tries a proof, for the readers of the bank. Hamlet serves it to its own reviewers (service.ts), and a run of
// the bank is a program beside Hamlet, so it serves its own: on this machine alone, with an address for each reader that nobody can guess.
import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { answerReviewer } from "../agent-tools.ts";
import type { Proof } from "../review.ts";

type Run = (proof: Proof, signal: AbortSignal) => Promise<string>;
export type ProofTool = Readonly<{ /** Where a reader's session finds the tool, by the name of its call. */ url: (call: string) => string; /** Answers this reader until the function it gives is called. */ serve: (call: string, run: Run) => () => void; close: () => Promise<void> }>;

export async function proofTool(): Promise<ProofTool> {
  const secret = randomBytes(32), readers = new Map<string, Run>(), keyOf = (call: string): string => createHmac("sha256", secret).update(call).digest("hex");
  const server = createServer(async (request, response) => {
    const end = (status: number, reply?: object): void => void response.writeHead(status, { "Content-Type": "application/json" }).end(reply && JSON.stringify(reply));
    try {
      const run = readers.get((request.url ?? "").slice(1));
      if (run === undefined) return end(403, { error: "unknown key" });
      if (request.method !== "POST") return end(405);
      const reply = await answerReviewer(await json(request), run);
      end(reply === null ? 202 : 200, reply ?? undefined);
    } catch (error) {
      end(500, { error: (error as Error).message });
    }
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: (call) => `http://127.0.0.1:${port}/${keyOf(call)}`,
    serve: (call, run) => (readers.set(keyOf(call), run), () => void readers.delete(keyOf(call))),
    close: () => new Promise((resolve) => { server.close(() => resolve()), server.closeAllConnections(); }),
  };
}
