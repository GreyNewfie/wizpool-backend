import { supabase } from "../db";
import processData from "./dataProcessor";
import { LeagueData, ProcessedTeamData } from "../types";
import { nflTeams, nbaTeams, mlbTeams } from "../data/teamsCatalog";

export default async function getLeagueData(
  league: string,
): Promise<LeagueData[]> {
  try {
    const { data: existingLeagueData, error: selectError } = await supabase
      .from(`${league.toLowerCase()}_data`)
      .select("*");

    if (selectError) {
      console.warn(`Error fetching ${league}_data`, selectError.message);
    }

    const leagueDataRows = (existingLeagueData || []) as LeagueData[];

    // If there is existing data check if it was updated today
    if (leagueDataRows.length > 0) {
      const lastUpdate = leagueDataRows[0].updated_at;
      console.log("Last Update:", lastUpdate);

      let lastUpdatedMs: number | null = null;
      if (typeof lastUpdate === "string") {
        // Normalize common DB timestamp format "YYYY-MM-DD HH:MM:SS" to ISO-like for parsing
        const normalized = lastUpdate.replace(" ", "T");
        const parsed = Date.parse(normalized);
        if (!Number.isNaN(parsed)) lastUpdatedMs = parsed;
      }

      if (lastUpdatedMs !== null) {
        const now = Date.now();
        const HOUR_MS = 60 * 60 * 1000;
        if (now - lastUpdatedMs < HOUR_MS) {
          console.log("League data is fresh (<1 hour); serving from db");
          return leagueDataRows;
        }
      }
    }

    // If reach here data doesn't exist or is outdated, fetch new data from external API and update the database
    let apiUrl = process.env[`${league.toUpperCase()}_API_URL`];
    if (!apiUrl)
      throw new Error(
        `${league.toUpperCase()}_API_URL environment variable is not set`,
      );

    // Determine season year using an August-July window.
    // Example: Aug 2024 - Jul 2025 => 2024; Aug 2025 - Jul 2026 => 2025
    function getSeasonYear(d: Date): number {
      const year = d.getFullYear();
      const month = d.getMonth(); // 0=Jan, 7=Aug
      return month >= 7 ? year : year - 1;
    }

    // TODO: Support past seasons by storing season-specific snapshots in DB.
    // For now, derive season year from the current date (Aug–Jul window).
    const seasonYear = getSeasonYear(new Date());

    // Allow two ways to specify the API URL:
    // 1) Use a placeholder token {SEASON} in the env url to be replaced (preferred)
    // 2) If the URL contains a concrete Standings/<year>, replace the year with the computed seasonYear
    if (apiUrl.includes("{SEASON}")) {
      apiUrl = apiUrl.replace("{SEASON}", String(seasonYear));
    } else {
      apiUrl = apiUrl.replace(/(Standings\/)\d{4}/, `$1${seasonYear}`);
    }

    // Fetch and process new data
    const newData: ProcessedTeamData[] = await processData(league, apiUrl);
    if (!newData)
      throw new Error(`${league.toUpperCase()} data processing failed`);

    // If the external API returned success but no teams (preseason/offseason),
    // return our static catalog instead of writing empties to the DB.
    if (Array.isArray(newData) && newData.length === 0) {
      const todayEmpty = new Date().toLocaleDateString("en-US");
      const catalogEmptyCase: ProcessedTeamData[] = (() => {
        switch (league.toLowerCase()) {
          case "nfl":
            return nflTeams;
          case "nba":
            return nbaTeams;
          case "mlb":
            return mlbTeams;
          default:
            return [];
        }
      })();

      if (catalogEmptyCase.length > 0) {
        function mapProcessTeamDatatoLeagueData(
          processedTeamData: ProcessedTeamData[],
          dateUpdated: string,
        ): LeagueData[] {
          return processedTeamData.map((team) => ({
            ...team,
            updated_at: dateUpdated,
          }));
        }

        console.warn(
          `External data empty for ${league.toUpperCase()}; serving fallback teams catalog.`,
        );
        return mapProcessTeamDatatoLeagueData(catalogEmptyCase, todayEmpty);
      }
    }

    // Clear old data from the database
    const { error: deleteError } = await supabase
      .from(`${league.toLowerCase()}_data`)
      .delete()
      .neq("key", "");

    if (deleteError) throw deleteError;

    // Insert new data into the database
    const { error: insertError } = await supabase
      .from(`${league.toLowerCase()}_data`)
      .insert(
        newData.map((team) => ({
          key: team.key,
          city: team.city,
          name: team.name,
          conference: team.conference,
          division: team.division,
          wins: team.wins,
          losses: team.losses,
        })),
      );

    if (insertError) throw insertError;

    function mapProcessTeamDatatoLeagueData(
      processedTeamData: ProcessedTeamData[],
      dateUpdated: string,
    ): LeagueData[] {
      return processedTeamData.map((team) => ({
        ...team,
        updated_at: dateUpdated,
      }));
    }

    const today = new Date().toLocaleDateString("en-US");
    const leagueData = mapProcessTeamDatatoLeagueData(newData, today);

    console.log(`${league.toUpperCase()} data is updated and stored in db`);
    // Return the new data
    return leagueData;
  } catch (error) {
    console.error(`Error in getLeagueData for ${league}:`, error);

    // Fallback: return a static, season-agnostic teams catalog.
    // This supports the Draft page when seasonal data is unavailable (e.g., preseason).
    const today = new Date().toLocaleDateString("en-US");

    const catalog: ProcessedTeamData[] = (() => {
      switch (league.toLowerCase()) {
        case "nfl":
          return nflTeams;
        case "nba":
          return nbaTeams;
        case "mlb":
          return mlbTeams;
        default:
          return [];
      }
    })();

    if (catalog.length > 0) {
      function mapProcessTeamDatatoLeagueData(
        processedTeamData: ProcessedTeamData[],
        dateUpdated: string,
      ): LeagueData[] {
        return processedTeamData.map((team) => ({
          ...team,
          updated_at: dateUpdated,
        }));
      }

      console.warn(
        `Returning fallback ${league.toUpperCase()} teams catalog due to missing/empty seasonal data.`,
      );
      return mapProcessTeamDatatoLeagueData(catalog, today);
    }

    // If no catalog exists, rethrow to preserve error behavior
    throw error;
  }
}
