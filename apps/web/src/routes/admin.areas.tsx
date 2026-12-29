import { createFileRoute } from "@tanstack/react-router";
import { AreasPage } from "../features/admin/areas-page";

/** Administration · Funktionen: which areas the company uses (ADR-0055). */
export const Route = createFileRoute("/admin/areas")({ component: AreasPage });
