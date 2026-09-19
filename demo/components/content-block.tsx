import type { ContentBlock } from "@agentclientprotocol/sdk";
import { AudioLines, CircleHelp, FileText, Image, Link, type LucideIcon } from "lucide-react";
import type React from "react";
import { Streamdown } from "streamdown";
import { cn } from "@/lib/utils";
import { logNever } from "../../src/utils/never.js";
import { CodeBlock } from "./code-block.js";

function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("min-w-0 text-sm leading-relaxed break-words", className)}>
      <Streamdown>{text}</Streamdown>
    </div>
  );
}

function WithHeader({
  icon: Icon,
  label,
  dataType,
  children,
}: {
  icon: LucideIcon;
  label: string;
  dataType: string;
  children: React.ReactNode;
}) {
  return (
    <div data-type={dataType} className="space-y-2">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </div>
      {children}
    </div>
  );
}

export function ContentBlockComponent({
  content,
  className,
}: {
  content: ContentBlock;
  className?: string;
}) {
  switch (content.type) {
    case "text":
      return (
        <div data-type="text">
          <Markdown text={content.text} className={className} />
        </div>
      );

    case "image":
      return (
        <WithHeader icon={Image} label="Image" dataType="image">
          <Markdown text={content.data} className={className} />
        </WithHeader>
      );

    case "audio":
      return (
        <WithHeader icon={AudioLines} label="Audio" dataType="audio">
          <Markdown text={content.data} className={className} />
        </WithHeader>
      );

    case "resource_link":
      return (
        <WithHeader icon={Link} label={content.name || "Resource Link"} dataType="resource_link">
          <a
            href={content.uri}
            className="text-sm break-all text-primary underline-offset-4 hover:underline"
            target="_blank"
            rel="noopener noreferrer"
          >
            {content.uri}
          </a>
        </WithHeader>
      );

    case "resource": {
      const resourceText =
        "text" in content.resource
          ? content.resource.text
          : "blob" in content.resource
            ? content.resource.blob
            : JSON.stringify(content.resource, null, 2);
      return (
        <WithHeader icon={FileText} label="Resource" dataType="resource">
          <Markdown text={resourceText} className={className} />
        </WithHeader>
      );
    }

    default:
      logNever(content);
      return (
        <WithHeader icon={CircleHelp} label="Unknown Content" dataType="unknown">
          <CodeBlock>{JSON.stringify(content, null, 2)}</CodeBlock>
        </WithHeader>
      );
  }
}
