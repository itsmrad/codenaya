import React from "react";

import { useFilePath } from "@/features/projects/hooks/use-files";
import { useEditor } from "@/features/editor/hooks/use-editor"

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbPage,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

import { Id } from "../../../../convex/_generated/dataModel";

export const FileBreadcrumbs = ({
  projectId,
}: {
  projectId: Id<"projects">;
}) => {
  const { activeTabId } = useEditor(projectId);
  const filePath = useFilePath(activeTabId);

  return (
    <div className="flex h-[30px] shrink-0 items-center px-4 md:px-[21px]">
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="flex-nowrap gap-1.5 overflow-hidden text-[12.5px] sm:gap-1.5">
          {activeTabId && filePath?.map((item, index) => (
            <React.Fragment key={item._id}>
              {index > 0 && <BreadcrumbSeparator>/</BreadcrumbSeparator>}
              <BreadcrumbItem className="min-w-0">
                {index === filePath.length - 1 ? (
                  <BreadcrumbPage title={item.name} className="truncate font-medium">{item.name}</BreadcrumbPage>
                ) : (
                  <span title={item.name} className="truncate">{item.name}</span>
                )}
              </BreadcrumbItem>
            </React.Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
};
