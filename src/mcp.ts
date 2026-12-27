// The MCP conversation, once: the agents' tools and the orchestrator's tools both answer through it.
import { Refused } from "./engine.ts";

export type Content = readonly object[];
export const said = (text: string): Content => [{ type: "text", text }];

/** Answers one MCP message. Null for a notification, which gets no reply. */
export async function answerMcp(m: any, tools: readonly object[], call: (name: string, args: any) => Content | Promise<Content>): Promise<object | null> {
  if (m?.id === undefined) return null;
  const reply = (result: object): object => ({ jsonrpc: "2.0", id: m.id, result });
  if (m.method === "initialize") return reply({ protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "harness", version: "0.1.0" } });
  if (m.method === "ping") return reply({});
  if (m.method === "tools/list") return reply({ tools });
  if (m.method !== "tools/call") return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `no method ${m.method}` } };
  try {
    return reply({ content: await call(m.params.name, m.params.arguments ?? {}) });
  } catch (error) {
    // A refusal is the caller's to fix. Anything else is this service's fault, and is raised.
    if (!(error instanceof Refused)) throw error;
    return reply({ content: said(`Refused:\n${error.problems.join("\n")}`), isError: true });
  }
}
