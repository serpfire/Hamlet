// A reporter for node --test: one line for each test file, with its milliseconds. See run.mjs.
export default async function* fileTimes(source) {
  for await (const { type, data } of source) if (type === "test:summary" && data.file) yield `${JSON.stringify([data.file, Math.round(data.duration_ms)])}\n`;
}
