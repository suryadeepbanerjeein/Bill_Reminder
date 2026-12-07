import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { internalError } from "../_shared/http.ts";

type DailyReminder = {
  id: string;
  reminder_date: string;
  user_id: string;
  channel: "push" | "email";
};

type ReminderItem = {
  email: string | null;
  bill_id: string;
  bill_name: string;
  amount: string | null;
  due_date: string | null;
  status: "overdue" | "due_today" | "expected_payment" | "generated" | "upcoming";
};

const STATUS_LABELS: Record<ReminderItem["status"], string> = {
  overdue: "Overdue",
  due_today: "Due today",
  expected_payment: "Payment expected",
  generated: "Generated",
  upcoming: "Upcoming",
};
const STATUS_ORDER = Object.keys(STATUS_LABELS) as ReminderItem["status"][];
const encoder = new TextEncoder();

function pushBody(items: ReminderItem[]): string {
  const lines: string[] = [];
  let displayed = 0;

  for (const status of STATUS_ORDER) {
    const names = items.filter((item) => item.status === status)
      .map((item) => item.bill_name.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (names.length === 0) continue;
    const prefix = STATUS_LABELS[status] + ": ";
    let line = prefix;
    for (const [nameIndex, name] of names.entries()) {
      const candidate = line + (nameIndex === 0 ? "" : ", ") + name;
      if (encoder.encode([...lines, candidate].join("\n")).length > 2400) break;
      line = candidate;
      displayed++;
    }
    if (line !== prefix) lines.push(line);
  }

  if (displayed < items.length) lines.push(`+${items.length - displayed} more in Bill Reminder`);
  return lines.join("\n");
}

serve(async (req: Request) => {
  const headers = { ...corsHeaders(req), "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });

  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  if (!cronSecret || req.headers.get("Authorization") !== `Bearer ${cronSecret}`) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { headers, status: 401 });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: claimed, error: claimError } = await supabase.rpc("claim_daily_reminders");
    if (claimError) throw claimError;

    async function dispatch(reminder: DailyReminder): Promise<"sent" | "skipped" | "failed"> {
      let status: "sent" | "skipped" | "failed" = "skipped";

      try {
        // A member may have paid, deleted, or disabled a bill after the claim.
        const { data, error } = await supabase.rpc("daily_reminder_items", {
          p_day: reminder.reminder_date,
          p_user_id: reminder.user_id,
          p_channel: reminder.channel,
        });
        if (error) throw error;

        const items: ReminderItem[] = data ?? [];
        items.sort((a, b) =>
          STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
          (a.due_date ?? "").localeCompare(b.due_date ?? "") ||
          a.bill_name.localeCompare(b.bill_name)
        );

        if (items.length > 0) {
          const title = items.length === 1
            ? "Bill Reminder: 1 bill"
            : `Bill Reminder: ${items.length} bills`;
          const endpoint = reminder.channel === "email" ? "email-sender" : "push-sender";
          const payload = reminder.channel === "email"
            ? {
              digestId: reminder.id,
              email: items[0].email,
              items: items.map((item) => ({
                userId: reminder.user_id,
                billId: item.bill_id,
                billName: item.bill_name,
                amount: item.amount,
                dueDate: item.due_date,
                status: item.status,
              })),
            }
            : {
              digestId: reminder.id,
              userId: reminder.user_id,
              title,
              body: pushBody(items),
              billId: items.length === 1 ? items[0].bill_id : null,
            };

          const response = await fetch(`${supabaseUrl}/functions/v1/${endpoint}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-cron-secret": cronSecret },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10_000),
          });
          const result = await response.json();
          if (!response.ok || result.success !== true) {
            throw new Error(`${endpoint} failed (HTTP ${response.status})`);
          }
          status = result.skipped ? "skipped" : "sent";
        }
      } catch (error) {
        status = "failed";
        console.error("Daily reminder delivery failed", reminder.id, error);
      }

      // Never release a claim for replay after an uncertain provider outcome.
      const { error: finishError } = await supabase.from("daily_reminder_deliveries")
        .update({ status, finished_at: new Date().toISOString() })
        .eq("id", reminder.id);
      if (finishError) console.error("Could not record daily reminder delivery", reminder.id, finishError);
      return status;
    }

    const reminders: DailyReminder[] = claimed ?? [];
    const counts = { sent: 0, skipped: 0, failed: 0 };
    for (let offset = 0; offset < reminders.length; offset += 5) {
      const results = await Promise.all(reminders.slice(offset, offset + 5).map(dispatch));
      for (const status of results) counts[status]++;
    }

    return new Response(JSON.stringify(counts), { headers });
  } catch (error) {
    return internalError(req, "reminder-dispatcher", error);
  }
});
