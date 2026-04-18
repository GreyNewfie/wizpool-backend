import { Router, Request, Response } from "express";
import {
  AuthenticatedRequest,
  InitDraftRequest,
  DraftSession,
} from "../types/index";
import { supabase } from "../db";
import { shuffle } from "../services/draftServices";

const router = Router();

router.post("/init", async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { poolId } = req.body as InitDraftRequest;

  if (!poolId) {
    return res
      .status(400)
      .json({ error: "poolId is required to initialize the draft" });
  }

  const { data: existing } = await supabase
    .from("draft_sessions")
    .select("id")
    .eq("pool_id", poolId)
    .in("status", ["pre_draft", "drafting"])
    .single();

  if (existing) {
    return res
      .status(409)
      .json({ message: "Draft already in pregress for this pool" });
  }

  // Fetch pool members
  const { data: players, error: fetchPlayersError } = await supabase
    .from("pool_players")
    .select("*")
    .eq("pool_id", poolId);

  if (fetchPlayersError) {
    console.error(
      "Supabase fetch error:",
      fetchPlayersError.message,
      fetchPlayersError.details,
    );
    return res.status(500).json({ error: "Failed to fetch pool players" });
  }

  if (!players || players.length === 0) {
    return res.status(404).json({ error: "No players found for this pool" });
  }

  // Shuffle the draft order
  const shuffledPlayers = shuffle(players);

  // Create a draft_sessions record
  const { data: draftSession, error: createDraftError } = await supabase
    .from("draft_sessions")
    .insert({
      pool_id: poolId,
      status: "pre_draft",
      pick_order: shuffledPlayers.map((p) => p.player_id),
      current_pick_index: 0,
    })
    .select("*")
    .single();

  if (createDraftError) {
    console.error(
      "Supabase insert error:",
      createDraftError.message,
      createDraftError.details,
    );
    return res.status(500).json({ error: "Failed to create draft session" });
  }

  // Return draft_session
  console.log("Draft session created:", draftSession);
  res.status(200).json({ draftSession });
});

export default router;
