import type {
    FeedItem,
    OpportunitiesFiltersResponse,
    OpportunitiesGraphResponse,
    Opportunity,
    OpportunityTvlPoint,
    OverviewResponse,
    PaginatedFeedResponse,
    PaginatedOpportunitiesResponse,
    SortDirection,
    SortField,
    TvlPoint,
} from "@yeelds/sdk";
import "server-only";

import feedJson from "./feed.json";
import filtersJson from "./filters.json";
import graphJson from "./graph.json";
import highlightsJson from "./highlights.json";
import metaJson from "./meta.json";
import opportunitiesJson from "./opportunities.json";
import opportunityTvlJson from "./opportunity-tvl.json";
import tvlJson from "./tvl.json";

// Static snapshot of the Yeelds API (refreshed by
// scripts/snapshot-mock-data.mjs), queried in memory with the backend's
// semantics. Timestamps are shifted at read time so the newest snapshot point
// is always "now" and time-windowed views never empty out.

const OPPORTUNITIES = opportunitiesJson as unknown as Opportunity[];
const OPPORTUNITY_TVL = opportunityTvlJson as unknown as Record<
    string,
    OpportunityTvlPoint[]
>;
const FEED = feedJson as unknown as FeedItem[];
const TVL = tvlJson as unknown as TvlPoint[];
const HIGHLIGHTS = highlightsJson as Record<
    keyof Omit<OverviewResponse, "tvl">,
    string[]
>;
const FILTERS = filtersJson as OpportunitiesFiltersResponse;
const GRAPH = graphJson as OpportunitiesGraphResponse;
const CAPTURED_AT = new Date(metaJson.capturedAt).getTime();

const MAX_PAGE_SIZE = 50;
const DEFAULT_SERIES_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

const OPPORTUNITIES_BY_KEY = new Map(
    OPPORTUNITIES.map((opportunity) => [key(opportunity), opportunity]),
);

export class MockApiError extends Error {
    constructor(
        public readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

export interface MockOpportunitiesQuery {
    page: number;
    pageSize: number;
    chains?: string[];
    protocols?: string[];
    strategies?: string[];
    tvlFrom?: number;
    tvlTo?: number;
    apyFrom?: number;
    apyTo?: number;
    minScore?: number;
    search?: string;
    sort?: SortField;
    direction?: SortDirection;
}

export interface MockFeedQuery {
    page: number;
    pageSize: number;
    publications?: string[];
}

function key({ chain, address }: { chain: string; address: string }): string {
    return `${chain}/${address}`;
}

function offsetMs(): number {
    return Math.max(0, Date.now() - CAPTURED_AT);
}

function shiftDate(date: string, offset: number): string {
    return new Date(new Date(date).getTime() + offset).toISOString();
}

function shiftOpportunity(
    opportunity: Opportunity,
    offset: number,
    withDerivation: boolean,
): Opportunity {
    const { grade, onChain } = opportunity;
    return {
        ...opportunity,
        onChain: onChain
            ? { ageDays: onChain.ageDays + Math.floor(offset / DAY_MS) }
            : onChain,
        grade: grade
            ? {
                  ...grade,
                  gradedAt: shiftDate(grade.gradedAt, offset),
                  derivation: withDerivation ? grade.derivation : undefined,
              }
            : grade,
    };
}

function seriesSince<T extends { capturedAt: string }>(
    points: T[],
    from: string | undefined,
    offset: number,
): T[] {
    const fromMs = from ? new Date(from).getTime() : NaN;
    if (from && Number.isNaN(fromMs))
        throw new MockApiError(400, `Invalid timestamp ${from} given`);

    const start = from ? fromMs : Date.now() - DEFAULT_SERIES_WINDOW_MS;
    return points
        .map((point) => ({
            ...point,
            capturedAt: shiftDate(point.capturedAt, offset),
        }))
        .filter((point) => new Date(point.capturedAt).getTime() >= start);
}

function validatePagination(page: number, pageSize: number) {
    if (!Number.isInteger(page) || page < 1)
        throw new MockApiError(
            400,
            `Invalid page ${page} given: pages are 1 based`,
        );
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE)
        throw new MockApiError(
            400,
            `Invalid page size ${pageSize} given: must be between 1 and ${MAX_PAGE_SIZE}`,
        );
}

function paginate<T>(items: T[], page: number, pageSize: number): T[] {
    return items.slice((page - 1) * pageSize, page * pageSize);
}

function sortValue(
    opportunity: Opportunity,
    field: SortField,
): number | null | undefined {
    switch (field) {
        case "apy":
            return opportunity.apy;
        case "tvl":
            return opportunity.tvlUsd;
        case "score":
            return opportunity.grade?.score;
    }
}

function compareKeys(a: Opportunity, b: Opportunity): number {
    if (a.chain !== b.chain) return a.chain < b.chain ? -1 : 1;
    if (a.address !== b.address) return a.address < b.address ? -1 : 1;
    return 0;
}

export function listOpportunities(
    query: MockOpportunitiesQuery,
): PaginatedOpportunitiesResponse {
    validatePagination(query.page, query.pageSize);
    const search = query.search?.toLowerCase();

    const matching = OPPORTUNITIES.filter((opportunity) => {
        const { tvlUsd, apy, grade } = opportunity;
        if (query.chains && !query.chains.includes(opportunity.chain))
            return false;
        if (
            query.protocols &&
            !query.protocols.includes(opportunity.protocol.slug)
        )
            return false;
        if (
            query.strategies &&
            !query.strategies.includes(opportunity.strategy)
        )
            return false;
        // Unknown TVL or grade never matches a bound, as in SQL.
        if (
            query.tvlFrom !== undefined &&
            !(tvlUsd != null && tvlUsd >= query.tvlFrom)
        )
            return false;
        if (
            query.tvlTo !== undefined &&
            !(tvlUsd != null && tvlUsd <= query.tvlTo)
        )
            return false;
        if (query.apyFrom !== undefined && apy < query.apyFrom) return false;
        if (query.apyTo !== undefined && apy > query.apyTo) return false;
        if (
            query.minScore !== undefined &&
            !(grade && grade.score >= query.minScore)
        )
            return false;
        if (search && !opportunity.name.toLowerCase().includes(search))
            return false;
        return true;
    });

    const { sort, direction = "desc" } = query;
    matching.sort((a, b) => {
        if (sort) {
            const valueA = sortValue(a, sort);
            const valueB = sortValue(b, sort);
            if (valueA != null && valueB == null) return -1;
            if (valueA == null && valueB != null) return 1;
            if (valueA != null && valueB != null && valueA !== valueB)
                return direction === "asc" ? valueA - valueB : valueB - valueA;
        }
        return compareKeys(a, b);
    });

    const offset = offsetMs();
    return {
        opportunities: paginate(matching, query.page, query.pageSize).map(
            (opportunity) => shiftOpportunity(opportunity, offset, false),
        ),
        totalItems: matching.length,
    };
}

export function getOpportunity(
    chain: string,
    address: string,
): Opportunity | null {
    const opportunity = OPPORTUNITIES_BY_KEY.get(key({ chain, address }));
    return opportunity ? shiftOpportunity(opportunity, offsetMs(), true) : null;
}

export function getOpportunityTvl(
    chain: string,
    address: string,
    from?: string,
): OpportunityTvlPoint[] | null {
    const id = key({ chain, address });
    if (!OPPORTUNITIES_BY_KEY.has(id)) return null;
    return seriesSince(OPPORTUNITY_TVL[id] ?? [], from, offsetMs());
}

export function getFilters(): OpportunitiesFiltersResponse {
    return FILTERS;
}

export function getGraph(): OpportunitiesGraphResponse {
    return GRAPH;
}

export function getOverview(tvlFrom?: string): OverviewResponse {
    const offset = offsetMs();
    const highlight = (keys: string[]) =>
        keys
            .map((id) => OPPORTUNITIES_BY_KEY.get(id))
            .filter((opportunity) => opportunity !== undefined)
            .map((opportunity) => shiftOpportunity(opportunity, offset, false));

    return {
        topGraded: highlight(HIGHLIGHTS.topGraded),
        topStableYield: highlight(HIGHLIGHTS.topStableYield),
        deepestLiquidity: highlight(HIGHLIGHTS.deepestLiquidity),
        topBlueChip: highlight(HIGHLIGHTS.topBlueChip),
        highestApy: highlight(HIGHLIGHTS.highestApy),
        tvl: seriesSince(TVL, tvlFrom, offset),
    };
}

export function listFeed(query: MockFeedQuery): PaginatedFeedResponse {
    validatePagination(query.page, query.pageSize);

    const matching = query.publications
        ? FEED.filter((item) => query.publications!.includes(item.publication))
        : FEED;

    const offset = offsetMs();
    return {
        items: paginate(matching, query.page, query.pageSize).map((item) => ({
            ...item,
            publishedAt: shiftDate(item.publishedAt, offset),
        })),
        totalItems: matching.length,
    };
}
