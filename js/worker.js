// Does the heavy work away from the page, so it doesn't freeze on big maps.
import { open, summary } from "./convert.js";
import { readZip, writeZip } from "./zip.js";

let job = null;
self.addEventListener("message", async ({ data: { id, type, value } }) => {
  try {
    let result;
    if (type === "open") {
      job = null;
      job = open(await readZip(await value.arrayBuffer()));
      result = summary(job);
    } else result = await writeZip(job.build(value));
    self.postMessage({ id, result });
  } catch (error) {
    console.error(error);
    self.postMessage({ id, error: error.message });
  }
});
