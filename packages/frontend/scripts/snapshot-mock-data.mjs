// Snapshots every Yeelds API response the frontend consumes into
// src/data/mock/, which the app serves in place of the backend.
//
// Usage: node scripts/snapshot-mock-data.mjs [baseUrl]
// baseUrl defaults to https://api.yeelds.ai/ and the YEELDS_API_TOKEN env var
// is sent as a bearer token when set.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE_URL = process.argv[2] ?? "https://api.yeelds.ai/";
const TOKEN = process.env.YEELDS_API_TOKEN;
const OUT_DIR = join(
    dirname(fileURLToPath(import.meta.url)),
    "../src/data/mock",
);
const PAGE_SIZE = 50;
const CONCURRENCY = 8;
// Far enough back to capture every stored timeseries point.
const SERIES_FROM = "2000-01-01T00:00:00Z";

async function get(path, params = {}) {
    const url = new URL(path, BASE_URL);
    for (const [key, value] of Object.entries(params))
        url.searchParams.set(key, String(value));

    const response = await fetch(url, {
        headers: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {},
    });
    const body = await response.text();
    if (!response.ok)
        throw new Error(`GET ${url} failed (${response.status}): ${body}`);

    const json = JSON.parse(body);
    if (json && typeof json === "object" && "message" in json)
        throw new Error(`GET ${url} returned an error: ${json.message}`);
    return json;
}

async function getAllPages(path, itemsKey) {
    const items = [];
    for (let page = 1; ; page++) {
        const response = await get(path, { page, pageSize: PAGE_SIZE });
        items.push(...response[itemsKey]);
        if (items.length >= response.totalItems) return items;
    }
}

async function mapConcurrent(values, fn) {
    const results = new Array(values.length);
    let next = 0;
    async function worker() {
        while (next < values.length) {
            const index = next++;
            results[index] = await fn(values[index]);
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return results;
}

function key({ chain, address }) {
    return `${chain}/${address}`;
}

async function main() {
    const capturedAt = new Date().toISOString();

    console.log("Fetching opportunity list...");
    const listed = await getAllPages("v1/opportunities", "opportunities");

    console.log(
        `Fetching ${listed.length} opportunity details and TVL series...`,
    );
    const opportunities = await mapConcurrent(listed, (opportunity) =>
        get(
            `v1/opportunities/${encodeURIComponent(opportunity.chain)}/${encodeURIComponent(opportunity.address)}`,
        ),
    );
    const tvlSeries = await mapConcurrent(listed, (opportunity) =>
        get(
            `v1/opportunities/${encodeURIComponent(opportunity.chain)}/${encodeURIComponent(opportunity.address)}/tvl`,
            { from: SERIES_FROM },
        ),
    );
    const opportunityTvl = Object.fromEntries(
        listed.map((opportunity, i) => [key(opportunity), tvlSeries[i]]),
    );

    console.log("Fetching filters, graph and overview...");
    const filters = await get("v1/opportunities/filters");
    const graph = await get("v1/opportunities/graph");
    const overview = await get("v1/overview", { tvlFrom: SERIES_FROM });
    const { tvl, ...highlightSets } = overview;
    const highlights = Object.fromEntries(
        Object.entries(highlightSets).map(([set, items]) => [
            set,
            items.map(key),
        ]),
    );

    console.log("Fetching feed...");
    const feed = await getAllPages("v1/feed", "items");

    await mkdir(OUT_DIR, { recursive: true });
    const files = {
        "meta.json": { capturedAt },
        "opportunities.json": opportunities,
        "opportunity-tvl.json": opportunityTvl,
        "filters.json": filters,
        "graph.json": graph,
        "highlights.json": highlights,
        "tvl.json": tvl,
        "feed.json": feed,
    };
    for (const [name, data] of Object.entries(files))
        await writeFile(join(OUT_DIR, name), `${JSON.stringify(data)}\n`);

    console.log(
        `Wrote ${opportunities.length} opportunities, ${graph.edges.length} edges, ${feed.length} feed items to ${OUT_DIR}`,
    );
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
