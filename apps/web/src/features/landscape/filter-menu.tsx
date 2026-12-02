/** The approved compact filter row: the existing popover and neutral chips. */
import { SlidersHorizontalIcon, XIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";

export interface ActiveFilter {
  readonly id: string;
  readonly label: string;
  readonly value?: string;
  readonly onRemove: () => void;
}

export function FilterMenu(props: {
  readonly active: readonly ActiveFilter[];
  readonly onReset: () => void;
  readonly children: ReactNode;
  /** Controls between the Filter button and the chips (the coverage report's segment). */
  readonly after?: ReactNode;
}) {
  const { t } = useTranslation();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            aria-label={`${t("explore.filters.label")}${props.active.length === 0 ? "" : ` · ${props.active.length}`}`}
          >
            <SlidersHorizontalIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            {t("explore.filters.label")}
            {props.active.length > 0 && (
              <span className="text-text-muted">{` · ${props.active.length}`}</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={t("explore.filters.label")}
          className="flex w-[300px] max-w-[calc(100vw-2rem)] flex-col gap-3 p-4"
        >
          {props.children}
          {props.active.length > 0 && (
            <button
              type="button"
              className="cursor-pointer self-start border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover"
              onClick={() => {
                // The button goes with the last filter: focus returns to the trigger, as a chip's
                // removal does, and the popover stays open.
                props.onReset();
                trigger.current?.focus();
              }}
            >
              {t("explore.filters.reset")}
            </button>
          )}
        </PopoverContent>
      </Popover>
      {props.after}
      {props.active.map((filter) => (
        <FilterChip
          key={filter.id}
          filter={filter}
          onRemove={() => {
            filter.onRemove();
            trigger.current?.focus();
          }}
        />
      ))}
    </>
  );
}

/**
 * One active filter as a neutral chip that removes it; `onRemove` also moves the focus,
 * as the chip itself goes. The diagnostics list shows its code filter with it too.
 */
export function FilterChip(props: {
  readonly filter: Pick<ActiveFilter, "label" | "value">;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation();
  const { filter } = props;
  return (
    <button
      type="button"
      onClick={props.onRemove}
      aria-label={t("explore.filters.remove", {
        filter: filter.value === undefined ? filter.label : `${filter.label}: ${filter.value}`,
      })}
      className="inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-md border-0 bg-track px-2 py-1 text-[13px] text-text-2 hover:bg-surface-subtle"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {filter.label}
        {filter.value === undefined ? "" : `: ${filter.value}`}
      </span>
      <XIcon aria-hidden="true" className="size-3.5 shrink-0" />
    </button>
  );
}
