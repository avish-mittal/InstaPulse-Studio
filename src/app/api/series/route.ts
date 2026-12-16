import { NextRequest, NextResponse } from "next/server";
import {
  createContentSeries,
  deleteContentSeries,
  listContentSeries,
} from "@/lib/series-manager";

export async function GET() {
  try {
    const series = listContentSeries();
    return NextResponse.json({ ok: true, series });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load series" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body?.title?.trim()) {
      return NextResponse.json({ error: "Series title is required" }, { status: 400 });
    }
    const created = createContentSeries(body);
    return NextResponse.json({ ok: true, series: created });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create series" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Series id is required" }, { status: 400 });
    }
    const deleted = deleteContentSeries(id);
    return NextResponse.json({ ok: deleted });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete series" },
      { status: 400 }
    );
  }
}
