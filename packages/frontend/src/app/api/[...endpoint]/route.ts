import type { SortDirection, SortField } from "@yeelds/sdk";
import type { NextRequest } from "next/server";

import {
    MockApiError,
    getFilters,
    getGraph,
    getOpportunity,
    getOpportunityTvl,
    getOverview,
    listFeed,
    listOpportunities,
} from "@/src/data/mock";

// Serves the static API snapshot in src/data/mock in place of the Yeelds
// backend, mirroring its routes, params and error shape.

function numberParam(params: URLSearchParams, name: string) {
    const raw = params.get(name);
    if (raw === null || raw === "") return undefined;

    const value = Number(raw);
    if (Number.isNaN(value))
        throw new MockApiError(400, `Invalid ${name} ${raw} given`);
    return value;
}

function listParam(params: URLSearchParams, name: string) {
    const values = params.get(name)?.split(",").filter(Boolean);
    return values?.length ? values : undefined;
}

function notFound(message: string) {
    return Response.json({ message }, { status: 404 });
}

function handle(endpoint: string[], params: URLSearchParams): Response {
    const [version, resource, ...rest] = endpoint;
    if (version !== "v1") return notFound("Not found");

    if (resource === "feed" && rest.length === 0)
        return Response.json(
            listFeed({
                page: numberParam(params, "page") ?? NaN,
                pageSize: numberParam(params, "pageSize") ?? NaN,
                publications: listParam(params, "publications"),
            }),
        );

    if (resource === "overview" && rest.length === 0)
        return Response.json(getOverview(params.get("tvlFrom") ?? undefined));

    if (resource !== "opportunities") return notFound("Not found");

    if (rest.length === 0)
        return Response.json(
            listOpportunities({
                page: numberParam(params, "page") ?? NaN,
                pageSize: numberParam(params, "pageSize") ?? NaN,
                chains: listParam(params, "chains"),
                protocols: listParam(params, "protocols"),
                strategies: listParam(params, "strategies"),
                tvlFrom: numberParam(params, "tvlFrom"),
                tvlTo: numberParam(params, "tvlTo"),
                apyFrom: numberParam(params, "apyFrom"),
                apyTo: numberParam(params, "apyTo"),
                minScore: numberParam(params, "minScore"),
                search: params.get("search") || undefined,
                sort: (params.get("sort") as SortField | null) ?? undefined,
                direction:
                    (params.get("direction") as SortDirection | null) ??
                    undefined,
            }),
        );

    if (rest.length === 1 && rest[0] === "filters")
        return Response.json(getFilters());

    if (rest.length === 1 && rest[0] === "graph")
        return Response.json(getGraph());

    const [chain, address, tail] = rest;
    if (rest.length === 2) {
        const opportunity = getOpportunity(chain, address);
        if (!opportunity)
            return notFound(`No opportunity ${address} on chain ${chain}`);
        return Response.json(opportunity);
    }

    if (rest.length === 3 && tail === "tvl") {
        const series = getOpportunityTvl(
            chain,
            address,
            params.get("from") ?? undefined,
        );
        if (!series)
            return notFound(`No opportunity ${address} on chain ${chain}`);
        return Response.json(series);
    }

    return notFound("Not found");
}

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ endpoint: string[] }> },
) {
    const { endpoint } = await params;

    try {
        return handle(endpoint, request.nextUrl.searchParams);
    } catch (error) {
        if (error instanceof MockApiError)
            return Response.json(
                { message: error.message },
                { status: error.status },
            );
        throw error;
    }
}
