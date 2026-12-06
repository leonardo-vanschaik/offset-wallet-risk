// Refresh the dated offline example: node --env-file=.env snapshot.js
import {writeFile} from "node:fs/promises";
import {report} from "./data.js";
if (!process.env.COINGECKO_API_KEY) throw Error("Set COINGECKO_API_KEY to refresh the snapshot.");
const data = await report(null);
if (data.source !== "example") throw Error("Live example unavailable: " + (data.note || data.source));
await writeFile(new URL("./sample.json", import.meta.url), JSON.stringify(data) + "\n");
console.log("sample.json written for", new Date(data.end).toISOString().slice(0, 10), "with", data.holdings.length, "holdings");
