"use client";

import { usePaginatedQuery } from "convex/react";
import { format } from "date-fns";
import { MessageSquareWarningIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";

import { api } from "../../../../convex/_generated/api";
import { DETAIL_KEYS, DETAIL_LABELS } from "../report";

const PAGE_SIZE = 20;

/** Problem reports, newest first. Admin only. */
export const ReportsList = () => {
  const { results, status, loadMore } = usePaginatedQuery(
    api.feedback.list,
    {},
    { initialNumItems: PAGE_SIZE },
  );

  if (status === "LoadingFirstPage") {
    return (
      <div className="space-y-2" aria-label="Loading reports">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    );
  }
  if (results.length === 0) {
    return (
      <Empty className="border border-dashed">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageSquareWarningIcon />
          </EmptyMedia>
          <EmptyTitle>No reports</EmptyTitle>
          <EmptyDescription>Problems users report show up here.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <>
      <ul className="space-y-3">
        {results.map((report) => (
          <li key={report._id}>
            <Card>
              <CardContent className="space-y-3">
                <p className="text-xs break-all text-muted-foreground">
                  <time dateTime={new Date(report._creationTime).toISOString()}>
                    {format(report._creationTime, "PPp")}
                  </time>
                  {" · "}
                  {report.email ?? report.userId}
                </p>
                <p className="text-sm break-words whitespace-pre-wrap">{report.message}</p>
                {report.pictureUrl && (
                  <a href={report.pictureUrl} target="_blank" rel="noopener noreferrer" className="block w-fit">
                    {/* eslint-disable-next-line @next/next/no-img-element -- Convex storage URL */}
                    <img src={report.pictureUrl} alt="Attached picture" className="max-h-60 max-w-full rounded-md border" />
                  </a>
                )}
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                  {DETAIL_KEYS.filter((key) => report.details[key] !== undefined).map((key) => (
                    <div key={key} className="contents">
                      <dt className="text-muted-foreground">{DETAIL_LABELS[key]}</dt>
                      <dd className="break-all">{report.details[key]}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => loadMore(PAGE_SIZE)} disabled={status === "LoadingMore"}>
            {status === "LoadingMore" && <Spinner />}
            Load more
          </Button>
        </div>
      )}
    </>
  );
};
