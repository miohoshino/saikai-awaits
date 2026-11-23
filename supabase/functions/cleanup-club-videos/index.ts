// クラブ内の動画 (SPEC v0.2 4-8), step 5: removes videos 24 hours after posting.
// Called every hour by pg_cron (see migration 20261120000000_club_videos_cleanup.sql)
// with the x-cleanup-key header. Not callable by app users.
//   1. Expired videos: delete the file, then the record.
//   2. Files with no record (an upload whose record was never made), older than 1 hour.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLEANUP_SECRET = Deno.env.get("CLEANUP_SECRET") || "";
const BUCKET = "club-videos";
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

async function removeFiles(paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100));
    if (error) throw new Error("storage remove: " + error.message);
  }
}

Deno.serve(async (req) => {
  const supplied = req.headers.get("x-cleanup-key") || "";
  if (!CLEANUP_SECRET || supplied !== CLEANUP_SECRET) return new Response("forbidden", { status: 403 });
  try {
    const { data: expired, error: e1 } = await supabase.from("club_videos")
      .select("id,path").lt("expires_at", new Date().toISOString()).limit(500);
    if (e1) throw new Error("select expired: " + e1.message);
    // Files first: if that fails the records stay and the next run tries again.
    await removeFiles((expired || []).map((v) => v.path));
    if (expired?.length) {
      const { error: e2 } = await supabase.from("club_videos").delete().in("id", expired.map((v) => v.id));
      if (e2) throw new Error("delete records: " + e2.message);
    }

    const { data: orphans, error: e3 } = await supabase.rpc("club_video_orphans");
    if (e3) throw new Error("orphans: " + e3.message);
    const orphanPaths = (orphans || []).map((o: { name: string }) => o.name);
    await removeFiles(orphanPaths);

    return Response.json({ expired: expired?.length || 0, orphans: orphanPaths.length });
  } catch (e) {
    console.error(e);
    return Response.json({ error: String(e) }, { status: 500 });
  }
});
