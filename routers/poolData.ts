import { Router, Request, Response } from "express";
import { supabase } from "../db";
import { PoolData } from "../types";
import { AuthenticatedRequest } from "../types/index";

const router = Router();

// Formate date to YYYY-MM-DD HH:MM:SS
function formatISODate(isoDateString: string) {
  return isoDateString.replace("T", " ").split(".")[0];
}

router.post("/", async (req, res) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const { id, name, league } = req.body as PoolData;

    if (!id || !name || !league) {
      return res.status(400).send("An id, name, and league are required");
    }

    const { error } = await supabase.from("pools").insert({
      id,
      name,
      league,
    });

    if (error) throw error;

    console.log(`Pool ${name} added to database`);
    res.status(201).json({ message: `Pool ${name} created successfully` });
  } catch (error) {
    console.log("Error adding pool to database: ", error);
    console.log("Pool data that failed to add: ", req.body);

    res.status(500).json({ error: "Failed to add pool" });
  }
});

// Get pool by pool ID
router.get("/:poolId", async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const { poolId } = req.params;

    if (!poolId)
      return res.status(400).send("A pool id is required to fetch pool by ID");

    const { data: pool, error } = await supabase
      .from("pools")
      .select("*")
      .eq("id", poolId)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        return res
          .status(404)
          .json({ error: `Pook with ID ${poolId} not found` });
      }
      throw error;
    }

    res.status(200).json(pool);
  } catch (error) {
    console.log("Error retrieving the pool from the database: ", error);
    res.status(500).json({ message: "Failed to retrieve pool" });
  }
});

//
router.get("/user/:userId", async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const { userId } = req.params;

    if (!userId)
      return res.status(400).send("A user ID is required to get user pools");

    const { data: pools, error } = await supabase
      .from("pools")
      .select(
        `
		id, 
		name,
		league,
		updated_at,
		created_at,
		user_pools!inner(user_id)
		`,
      )
      .eq("user_pools.user_id", userId);

    if (error) throw error;

    // If no pools are found for the user, return an empty array
    if (!pools || pools.length === 0)
      return res
        .status(200)
        .json({ message: "No pools found for user", pools: [] });

    const formattedPools = pools.map((p) => ({
      id: p.id,
      name: p.name,
      league: p.league,
      dateUpdated: p.updated_at,
      dateCreated: p.created_at,
    }));

    res.status(200).json(formattedPools);
  } catch (error) {
    console.error("Error retrieving user pools from database: ", error);
    res.status(500).json({ error: "Failed to fetch user pools" });
  }
});

router.delete("/:poolId", async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId)
    return res.status(401).json({ error: "Unauthorized" });

  try {
    const { poolId } = req.params;

    if (!poolId)
      return res.status(400).json({ error: "A pool ID is required" });

    const { error } = await supabase.from("pools").delete().eq("id", poolId);

    if (error) throw error;

    res.status(200).json({
      message: `Pool ${poolId} and all associated data has been deleted successfully`,
    });
  } catch (error) {
    console.error("Error deleting pool from database: ", error);
    res.status(500).json({
      error: "Failed to delete pool",
      details: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

export default router;
