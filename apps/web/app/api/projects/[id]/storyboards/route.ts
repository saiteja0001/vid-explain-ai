import { readStoryboardList, startStoryboard } from "@/src/storyboards/http";

export const runtime = "nodejs";
export const maxDuration = 75;
export const GET = readStoryboardList;
export const POST = startStoryboard;
