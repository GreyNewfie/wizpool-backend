import { Router } from "express";
import { PlayerData } from "../types";
import { supabase } from "../db";

const router = Router();

router.post("/", async (req, res) => {
  try {
    const { id, name } = req.body as PlayerData;

    if (!id || !name) {
      return res.status(400).send("Player id and name are required");
    }

    const { error } = await supabase.from("players").insert({ id, name });

    if (error) throw error;

    console.log(`Player ${name} added to database`);
    res.status(201).json({ message: `Player ${name} created successfully` });
  } catch (error) {
    console.log("Error adding player to database: ", error);
    console.log("Player data that failed to add: ", req.body);

    res.status(500).json({ error: "Failed to add player" });
  }
});

router.get("/:playerId", async (req, res) => {
  try {
    const { playerId } = req.params;

    if (!playerId) return res.status(400).send("A player ID is required");

    const { data: player, error } = await supabase
      .from("players")
      .select("*")
      .eq("id", playerId)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        return res
          .status(404)
          .json({ error: `Player with ID ${playerId} not found` });
      }
      throw error;
    }

    res.status(200).json(player);
  } catch (error) {
    console.log(`Error trying to get player: `, error);
    res.status(500).json({ message: "Failed to retrieve player" });
  }
});

export default router;
