import { read, remove, rename } from "@/src/projects/http";

export const runtime = "nodejs";
export const GET = read;
export const PATCH = rename;
export const DELETE = remove;
