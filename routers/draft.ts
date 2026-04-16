import { Router, Request, Response } from "express";
import {
  AuthenticatedRequest,
  InitDraftRequest,
  DraftSession,
} from "../types/index";
import { supabase } from "../db";

const router = Router();

router.post("/init", async (req: Request, res: Response) => {
  //   const authReq = req as AuthenticatedRequest;

  //   if (!authReq.auth.userId) {
  //     return res.status(401).json({ error: "Unauthorized" });
  //   }

  const { poolId } = req.body as InitDraftRequest;

  if (!poolId) {
    res
      .status(400)
      .json({ error: "poolId is required to initialize the draft" });
  }

  // Fetch pool members
  const { data: players, error } = await supabase
    .from("pool_players")
    .select("*")
    .eq("pool_id", poolId);
  // Shuffle the draft order
  // Create a draft_sessions record

  res.json({ message: "Players:", players });
});

export default router;
