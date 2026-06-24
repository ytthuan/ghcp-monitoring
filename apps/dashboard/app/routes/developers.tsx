import { useMemo, useRef } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Download, Search, Users } from "lucide-react";
import { useFilters } from "~/lib/use-filters";
import { BarHorizontal } from "~/components/charts/BarHorizontal";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Button } from "~/components/ui/button";
import { TableSkeleton } from "~/components/layout/Skeletons";
import { EmptyState } from "~/components/layout/EmptyState";
import { FormatCell } from "~/components/data/FormatCell";
import { FiltersSchema, type DeveloperRow, type Filters } from "~/lib/types";
import { cn } from "~/lib/utils";
import { useKeyboardRowNav } from "./-leaderboard/useKeyboardRowNav";
import { useSorted } from "./-leaderboard/useSorted";
import { SortHeader } from "./-leaderboard/SortHeader";
import { downloadCsv, todayStamp } from "./-leaderboard/csv";
import { useFocusActiveRow } from "./-leaderboard/useFocusActiveRow";

const UNATTRIBUTED = "(unattributed)";

const fetchDevelopers = createServerFn({ method: "POST" })
  .inputValidator((d: Filters) => FiltersSchema.parse(d))
  .handler(async ({ data }) => {
    const { getByDeveloper } = await import("~/server/queries/by_developer");
    return getByDeveloper(data);
  });

export const Route = createFileRoute("/developers")({
  component: DevelopersPage,
});

type DeveloperKey = "developer" | "machines" | "calls" | "input" | "output";
const COLS = 5;

function developerValue(r: DeveloperRow, k: DeveloperKey): number | string {
  switch (k) {
    case "developer":
      return r.developer;
    default:
      return r[k];
  }
}

function DevelopersPage() {
  const { filters } = useFilters();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ["developers", filters],
    queryFn: () => fetchDevelopers({ data: filters }),
  });

  const rows: DeveloperRow[] = q.data ?? [];
  const { sorted, sortKey, sortDir, toggle } = useSorted<
    DeveloperRow,
    DeveloperKey
  >(rows, "calls", "desc", developerValue);

  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const drilldown = (i: number) => {
    const r = sorted[i];
    if (!r) return;
    // The empty-string developer cannot be expressed as a filter value and
    // would return zero rows, so the synthetic `(unattributed)` bucket is not
    // drilldownable.
    if (r.developer === UNATTRIBUTED) return;
    void navigate({
      to: "/calls",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        developers: [r.developer],
      }),
    });
  };
  const { rowProps, activeIndex } = useKeyboardRowNav(sorted.length, (i) => {
    drilldown(i);
  });
  useFocusActiveRow(tbodyRef, activeIndex);

  const top = useMemo(() => {
    return rows
      .slice()
      .sort((a, b) => b.calls - a.calls)
      .slice(0, 8)
      .map((r) => ({ developer: r.developer, calls: r.calls }));
  }, [rows]);

  function exportCsv() {
    downloadCsv(
      `developers-${todayStamp()}.csv`,
      ["developer", "machines", "calls", "input", "output"],
      sorted.map((r) => [r.developer, r.machines, r.calls, r.input, r.output]),
    );
  }

  if (q.isLoading) return <TableSkeleton rows={10} cols={COLS} />;
  if (q.error) throw q.error;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              Leaderboard
            </div>
            <CardTitle>Per-developer breakdown</CardTitle>
            <p className="text-xs text-muted-foreground">
              Developer identity is opt-in PII. Calls without{" "}
              <code className="font-mono">COPILOT_DEV_ID</code> appear as{" "}
              <span className="font-mono">{UNATTRIBUTED}</span>.
            </p>
          </div>
          <div className="shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exportCsv}
              aria-label="Export developers as CSV"
              disabled={sorted.length === 0}
            >
              <Download className="h-4 w-4" aria-hidden />
              Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="relative max-h-[70vh] overflow-auto rounded-md border">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_hsl(var(--border))]">
                <TableRow>
                  <TableHead>
                    <SortHeader
                      label="Developer"
                      active={sortKey === "developer"}
                      dir={sortDir}
                      onClick={() => toggle("developer")}
                    />
                  </TableHead>
                  <TableHead className="text-right">
                    <SortHeader
                      label="Machines"
                      align="right"
                      active={sortKey === "machines"}
                      dir={sortDir}
                      onClick={() => toggle("machines")}
                    />
                  </TableHead>
                  <TableHead className="text-right">
                    <SortHeader
                      label="Calls"
                      align="right"
                      active={sortKey === "calls"}
                      dir={sortDir}
                      onClick={() => toggle("calls")}
                    />
                  </TableHead>
                  <TableHead className="text-right">
                    <SortHeader
                      label="Input"
                      align="right"
                      active={sortKey === "input"}
                      dir={sortDir}
                      onClick={() => toggle("input")}
                    />
                  </TableHead>
                  <TableHead className="text-right">
                    <SortHeader
                      label="Output"
                      align="right"
                      active={sortKey === "output"}
                      dir={sortDir}
                      onClick={() => toggle("output")}
                    />
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody ref={tbodyRef}>
                {sorted.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={COLS} className="p-0">
                      <EmptyState
                        icon={Search}
                        title="No developers match these filters"
                        description="Loosen the time range or clear filters to see developer activity."
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  sorted.map((r, i) => {
                    const props = rowProps(i);
                    const isUnattributed = r.developer === UNATTRIBUTED;
                    return (
                      <TableRow
                        key={r.developer}
                        {...props}
                        aria-rowindex={i + 1}
                        onClick={
                          isUnattributed ? undefined : () => drilldown(i)
                        }
                        onKeyDown={
                          isUnattributed
                            ? undefined
                            : (e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  drilldown(i);
                                }
                              }
                        }
                        className={cn(
                          "outline-none data-[active=true]:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                          !isUnattributed && "cursor-pointer",
                        )}
                      >
                        <TableCell className="font-mono text-xs">
                          {r.developer}
                        </TableCell>
                        <TableCell className="text-right">
                          <FormatCell kind="number" value={r.machines} />
                        </TableCell>
                        <TableCell className="text-right">
                          <FormatCell kind="number" value={r.calls} />
                        </TableCell>
                        <TableCell className="text-right">
                          <FormatCell kind="number" value={r.input} />
                        </TableCell>
                        <TableCell className="text-right">
                          <FormatCell kind="number" value={r.output} />
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              Top 8
            </div>
            <CardTitle>Calls by developer</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          {top.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No developer activity in this window"
              description="Widen the time range or clear filters to see top developers."
            />
          ) : (
            <BarHorizontal data={top} xKey="calls" yKey="developer" />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
