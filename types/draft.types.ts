export type draft_status = 'pre_draft' | 'drafting' | 'completed';

export interface DraftSession {
  id: string;
  pool_id: string;
  status: draft_status;
  pick_order: string[];
  current_pick_index: number;
  settings: {
    seconds_per_pick: number;
  };
  created_at: string;
  started_at: string;
  pick_sequence: 'snake' | 'weighted';
  expires_at: string | null;
}

export interface DraftPick {
  id: string;
  session_id: string;
  player_id: string;
  team_key: string;
  pick_number: number;
  picked_at: string;
}

export interface StartDraftRequest {
  sessionId: string;
  playerOrder?: string[];
}

export interface InitDraftRequest {
  poolId: string;
  settings: {
    timePerPick: number;
    teamsPerPlayer: number;
    pickSequence: 'snake' | 'weighted';
  };
}
