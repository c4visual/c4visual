import { createFileRoute } from "@tanstack/react-router";
import { MyInterviewsPage } from "../features/interviews/my-interviews-page";
export const Route = createFileRoute("/interviews/")({ component: MyInterviewsPage });
