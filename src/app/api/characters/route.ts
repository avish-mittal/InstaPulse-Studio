import { NextRequest, NextResponse } from "next/server";
import {
  createCharacterPersona,
  deleteCharacterPersona,
  listCharacterPersonas,
  updateCharacterPersona,
} from "@/lib/series-manager";

export async function GET() {
  try {
    const characters = listCharacterPersonas();
    return NextResponse.json({ ok: true, characters });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load character personas" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body?.name?.trim()) {
      return NextResponse.json({ error: "Character name is required" }, { status: 400 });
    }
    const character = createCharacterPersona(body);
    return NextResponse.json({ ok: true, character });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create character" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body?.id) {
      return NextResponse.json({ error: "Character id is required" }, { status: 400 });
    }
    const character = updateCharacterPersona(body.id, body);
    if (!character) {
      return NextResponse.json({ error: "Character not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, character });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update character" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Character id is required" }, { status: 400 });
    }
    const deleted = deleteCharacterPersona(id);
    return NextResponse.json({ ok: deleted });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete character" },
      { status: 400 }
    );
  }
}
