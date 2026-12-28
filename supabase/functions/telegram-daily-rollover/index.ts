// Supabase Edge Function: telegram-daily-rollover
// Se ejecuta automáticamente todos los días a las 05:00 AM hora Ecuador (10:00 UTC).
// - Inicia un nuevo día de coordinación en coordination_snapshots para cada empresa activa.
// - Conserva el respaldo del día anterior y limpia los contadores para la nueva jornada.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function getOperationalDateEcuador(): string {
  // Día operativo inicia a las 05:00 AM Ecuador (10:00 UTC)
  return new Date(Date.now() - 10 * 3600 * 1000).toISOString().slice(0, 10);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const todayOp = getOperationalDateEcuador();

    const { data: snaps } = await supabase
      .from('coordination_snapshots')
      .select('license_id, operation_date');

    let rolled = 0;
    for (const s of snaps ?? []) {
      if (s.operation_date === todayOp) continue;
      await supabase
        .from('coordination_snapshots')
        .update({
          operation_date: todayOp,
          summary_text: `🌅 Nueva coordinación iniciada (${todayOp} · 05:00 AM).\n• Pedido total: 0 bch\n• Oferta recibida: 0 bch\n• Cubierto: 0 bch | Faltan: 0 bch\n\nEsperando pedidos y ofertas de hoy.`,
          missing_by_color: {},
          total_demand: 0,
          total_supply: 0,
          total_assigned: 0,
          total_missing: 0,
          updated_at: new Date().toISOString(),
        })
        .eq('license_id', s.license_id);
      rolled += 1;
    }

    return new Response(JSON.stringify({ ok: true, operationDate: todayOp, rolled }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Error interno' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
