// A held change that goes on the owner's words, or on words that a session passes on (owners-words-rig.ts).
import { test } from "node:test";
import { hold } from "./owners-words-rig.ts";

test("words of the owner's let a held change go only as the owner meant them", (t) => hold(t, /^a held change, on .*words/));
