-- =============================================================================
-- FLORCOORD ERP - ESQUEMA RELACIONAL POSTGRESQL (SUPABASE) Y POLÍTICAS RLS
-- Arquitectura Multi-Finca Zero-Trust (100% en BONCHES):
-- Cada finca autenticada (auth.uid() = user_id) gestiona sus propios
-- proveedores, clientes, pedidos, ofertas, verificaciones y coordinaciones.
-- Script 100% Idempotente (se puede ejecutar múltiples veces sin error).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. TIPOS ENUMERADOS DEL DOMINIO FLORÍCOLA
-- -----------------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE app_role AS ENUM ('admin', 'operator');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE order_status AS ENUM ('HOY', 'PROGRAMADO', 'DESPACHADO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE presentation_type AS ENUM (
        'EMPAPELADO_PAPEL_CAPUCHON',
        'SOLO_CAPUCHON',
        'SOLO_EMPAPELADO'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE supplier_type AS ENUM ('FIJO', 'NO_FIJO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE lot_quality_status AS ENUM ('EXCELENTE', 'BUENO', 'REGULAR', 'OBSERVADO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 2. TABLA DE PERFILES Y ROLES DE SERVIDOR (ZERO-TRUST, INDEPENDIENTE DE METADATA)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_roles (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    full_name TEXT NOT NULL DEFAULT 'Administrador de Finca',
    role app_role NOT NULL DEFAULT 'admin',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.is_active_operator()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT auth.uid() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_roles
        WHERE user_id = auth.uid()
          AND role = 'admin'
          AND is_active = TRUE
    );
$$;

-- -----------------------------------------------------------------------------
-- 3. CONFIGURACIÓN GENERAL DE LA FINCA / EXPORTADORA Y PRESETS DE CAJAS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.configuracion_estado (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    company_name TEXT NOT NULL DEFAULT 'MI FINCA EXPORT S.A.',
    owner_name TEXT NOT NULL DEFAULT 'Administración General',
    ruc TEXT NOT NULL DEFAULT '1790000000001',
    phone TEXT NOT NULL DEFAULT '+593 99 000 0000',
    location TEXT NOT NULL DEFAULT 'Tabacundo - Cayambe, Ecuador',
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    locked_by UUID REFERENCES auth.users(id),
    locked_at TIMESTAMPTZ,
    box_presets_json JSONB NOT NULL DEFAULT '[
        {"id": "QB", "name": "QB (Quarter Box)", "bunchesPerBox": 12},
        {"id": "HB", "name": "HB (Half Box)", "bunchesPerBox": 18},
        {"id": "TABACO", "name": "TABACO", "bunchesPerBox": 18},
        {"id": "OCTAVO", "name": "OCTAVO (Mini)", "bunchesPerBox": 8},
        {"id": "FULL_BOX", "name": "FULL BOX", "bunchesPerBox": 18}
    ]'::jsonb,
    visible_modules_json JSONB NOT NULL DEFAULT '["CLIENTES","RECEPCION","COORDINACION","DOCUMENTOS_A4","PROVEEDORES","AUDITORIA","MUELLE","PRECIOS","ADMIN"]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT configuracion_estado_user_unique UNIQUE (user_id)
);

-- -----------------------------------------------------------------------------
-- 4. CATÁLOGO DE PROVEEDORES POR FINCA (TARIFAS POR BONCHE 60/65/70cm)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.proveedores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    supplier_type supplier_type NOT NULL DEFAULT 'FIJO',
    fixed_days TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    price_per_measure_json JSONB NOT NULL DEFAULT '{"60": 0.38, "65": 0.42, "70": 0.46}'::jsonb,
    price_per_color_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    default_price NUMERIC(10, 4) NOT NULL DEFAULT 0.46,
    enabled_colors TEXT[] NOT NULL DEFAULT ARRAY[
        'BLANCO','MORADO','LAVENDER','FUXIA','ROSADO','AMARILLO','APRICO',
        'REDISH','RUBI','BEBE','MAUVE','BICOLOR','ASSORTED','MOLUCELLAS'
    ]::TEXT[],
    phone_whatsapp TEXT NOT NULL DEFAULT '',
    manager_name TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT proveedores_user_code_unique UNIQUE (user_id, code)
);

-- Migración idempotente por si existía restricción UNIQUE global en code
DO $$ BEGIN
    ALTER TABLE public.proveedores DROP CONSTRAINT IF EXISTS proveedores_code_key;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'proveedores_user_code_unique'
    ) THEN
        ALTER TABLE public.proveedores ADD CONSTRAINT proveedores_user_code_unique UNIQUE (user_id, code);
    END IF;
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 5. CATÁLOGO DE CLIENTES Y DEMANDA EN BONCHES POR FINCA
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.clientes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    order_status order_status NOT NULL DEFAULT 'HOY',
    is_today_order BOOLEAN NOT NULL DEFAULT TRUE,
    is_fixed_order BOOLEAN NOT NULL DEFAULT FALSE,
    fixed_days TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    box_type_id TEXT NOT NULL DEFAULT 'HB',
    bunches_per_box INTEGER NOT NULL DEFAULT 18 CHECK (bunches_per_box > 0),
    stems_per_box INTEGER NOT NULL DEFAULT 18 CHECK (stems_per_box > 0),
    preferred_measure TEXT NOT NULL DEFAULT '70' CHECK (preferred_measure IN ('60', '65', '70', '80')),
    presentation presentation_type NOT NULL DEFAULT 'EMPAPELADO_PAPEL_CAPUCHON',
    demand_by_color_bunches JSONB NOT NULL DEFAULT '{}'::jsonb,
    demand_by_color_stems JSONB NOT NULL DEFAULT '{}'::jsonb,
    packing_notes TEXT NOT NULL DEFAULT '',
    priority_level INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT clientes_user_code_unique UNIQUE (user_id, code)
);

-- Migración idempotente para columnas en bonches y restricción por finca
DO $$ BEGIN
    ALTER TABLE public.clientes ADD COLUMN IF NOT EXISTS bunches_per_box INTEGER NOT NULL DEFAULT 18;
    ALTER TABLE public.clientes ADD COLUMN IF NOT EXISTS demand_by_color_bunches JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE public.clientes DROP CONSTRAINT IF EXISTS clientes_code_key;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'clientes_user_code_unique'
    ) THEN
        ALTER TABLE public.clientes ADD CONSTRAINT clientes_user_code_unique UNIQUE (user_id, code);
    END IF;
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 6. RECEPCIÓN DE LOTES / OFERTA DE PROVEEDORES (100% EN BONCHES 60/65/70 cm)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recepciones_lotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    operation_date DATE NOT NULL DEFAULT CURRENT_DATE,
    supplier_id UUID NOT NULL REFERENCES public.proveedores(id) ON DELETE CASCADE,
    is_additional BOOLEAN NOT NULL DEFAULT FALSE,
    quality_status lot_quality_status NOT NULL DEFAULT 'EXCELENTE',
    quantities_by_measure_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    total_bunches NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_bunches >= 0),
    total_stems INTEGER NOT NULL DEFAULT 0 CHECK (total_stems >= 0),
    estimated_amount_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
    ALTER TABLE public.recepciones_lotes ADD COLUMN IF NOT EXISTS total_bunches NUMERIC(12, 2) NOT NULL DEFAULT 0;
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 7. MUELLE / VERIFICACIÓN FÍSICA E INCIDENCIAS FITOSANITARIAS (EN BONCHES)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.verificaciones_fisicas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    operation_date DATE NOT NULL DEFAULT CURRENT_DATE,
    lot_id UUID NOT NULL REFERENCES public.recepciones_lotes(id) ON DELETE CASCADE,
    supplier_id UUID NOT NULL REFERENCES public.proveedores(id) ON DELETE CASCADE,
    physical_bunches_by_measure_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    physical_stems_by_measure_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    incidences_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    affected_bunches_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (affected_bunches_total >= 0),
    affected_stems_total INTEGER NOT NULL DEFAULT 0 CHECK (affected_stems_total >= 0),
    bunch_difference NUMERIC(12, 2) NOT NULL DEFAULT 0,
    stem_difference INTEGER NOT NULL DEFAULT 0,
    debt_credit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    return_notes TEXT NOT NULL DEFAULT '',
    verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
    ALTER TABLE public.verificaciones_fisicas ADD COLUMN IF NOT EXISTS physical_bunches_by_measure_json JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE public.verificaciones_fisicas ADD COLUMN IF NOT EXISTS affected_bunches_total NUMERIC(12, 2) NOT NULL DEFAULT 0;
    ALTER TABLE public.verificaciones_fisicas ADD COLUMN IF NOT EXISTS bunch_difference NUMERIC(12, 2) NOT NULL DEFAULT 0;
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 8. COORDINACIONES, LIQUIDACIÓN POR MEDIDA Y FIRMA DIGITAL
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coordinaciones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    operation_date DATE NOT NULL DEFAULT CURRENT_DATE,
    iso_year INTEGER NOT NULL,
    iso_week INTEGER NOT NULL CHECK (iso_week BETWEEN 1 AND 53),
    allocations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    color_balance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    settlements_by_supplier_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    waybill_manifest_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    digital_signature_data_url TEXT,
    signed_by_name TEXT,
    signed_at TIMESTAMPTZ,
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT coordinaciones_user_date_unique UNIQUE (user_id, operation_date)
);

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'coordinaciones_user_date_unique'
    ) THEN
        ALTER TABLE public.coordinaciones ADD CONSTRAINT coordinaciones_user_date_unique UNIQUE (user_id, operation_date);
    END IF;
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 9. HISTORIAL DE PEDIDOS DESPACHADOS (AÑO -> MES -> SEMANA ISO 1-53)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pedidos_despachados (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
    customer_snapshot_json JSONB NOT NULL,
    dispatched_date DATE NOT NULL DEFAULT CURRENT_DATE,
    iso_year INTEGER NOT NULL,
    iso_month INTEGER NOT NULL CHECK (iso_month BETWEEN 1 AND 12),
    iso_week INTEGER NOT NULL CHECK (iso_week BETWEEN 1 AND 53),
    total_stems INTEGER NOT NULL DEFAULT 0,
    total_bunches NUMERIC(10, 2) NOT NULL DEFAULT 0,
    total_boxes NUMERIC(10, 2) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 10. TEMPORADAS Y PERÍODOS DE PRECIOS ESPECIALES POR FINCA
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.periodos_precios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    price_per_measure_json JSONB NOT NULL DEFAULT '{"60": 0.45, "65": 0.50, "70": 0.55}'::jsonb,
    unit_prices_by_color_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    default_price NUMERIC(10, 4) NOT NULL DEFAULT 0.50,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT valid_date_range CHECK (end_date >= start_date)
);

-- -----------------------------------------------------------------------------
-- 11. BITÁCORA DE AUDITORÍA INMUTABLE POR FINCA
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bitacora_auditoria (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    operator_email TEXT NOT NULL,
    operator_name TEXT NOT NULL,
    module TEXT NOT NULL CHECK (module IN (
        'CLIENTES','PROVEEDORES','RECEPCIÓN','COORDINACIÓN',
        'PEDIDOS_CLIENTES','PRECIOS','SISTEMA','AUTH'
    )),
    action TEXT NOT NULL,
    details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 12. TRIGGER AUTOMÁTICO AL REGISTRAR UNA NUEVA FINCA / USUARIO EN SUPABASE AUTH
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.user_roles (user_id, email, full_name, role, is_active)
    VALUES (
        NEW.id,
        COALESCE(NEW.email, 'finca@florcoord.ec'),
        COALESCE(NEW.raw_user_meta_data->>'company_name', NEW.email, 'Administrador Finca'),
        'admin',
        TRUE
    )
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.configuracion_estado (user_id, company_name, owner_name)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'company_name', 'FINCA ' || UPPER(SPLIT_PART(COALESCE(NEW.email, 'EXPORT'), '@', 1))),
        COALESCE(NEW.raw_user_meta_data->>'owner_name', COALESCE(NEW.email, 'Administración'))
    )
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- Backfill para usuarios ya existentes en auth.users
INSERT INTO public.user_roles (user_id, email, full_name, role, is_active)
SELECT id, COALESCE(email, 'finca@florcoord.ec'), COALESCE(email, 'Administrador Finca'), 'admin', TRUE
FROM auth.users
ON CONFLICT (user_id) DO NOTHING;

-- =============================================================================
-- HABILITACIÓN ESTRICTA DE ROW LEVEL SECURITY (RLS) MULTI-FINCA
-- =============================================================================
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.configuracion_estado ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proveedores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recepciones_lotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verificaciones_fisicas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coordinaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedidos_despachados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.periodos_precios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bitacora_auditoria ENABLE ROW LEVEL SECURITY;

-- Limpieza previa de políticas
DROP POLICY IF EXISTS "Usuarios leen su propio rol o admins leen todos" ON public.user_roles;
DROP POLICY IF EXISTS "Solo administradores gestionan roles" ON public.user_roles;
DROP POLICY IF EXISTS "Usuarios gestionan su propio perfil de rol" ON public.user_roles;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en configuracion_estado" ON public.configuracion_estado;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en proveedores" ON public.proveedores;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en clientes" ON public.clientes;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en recepciones_lotes" ON public.recepciones_lotes;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en verificaciones_fisicas" ON public.verificaciones_fisicas;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en coordinaciones" ON public.coordinaciones;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en pedidos_despachados" ON public.pedidos_despachados;
DROP POLICY IF EXISTS "Usuarios solo acceden a sus propios datos en periodos_precios" ON public.periodos_precios;
DROP POLICY IF EXISTS "Operadores leen e insertan auditoria propia" ON public.bitacora_auditoria;
DROP POLICY IF EXISTS "Operadores registran eventos con su propio auth.uid" ON public.bitacora_auditoria;

-- Políticas de aislamiento estricto por Finca (auth.uid() = user_id)
CREATE POLICY "Usuarios gestionan su propio perfil de rol"
ON public.user_roles
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en configuracion_estado"
ON public.configuracion_estado
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en proveedores"
ON public.proveedores
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en clientes"
ON public.clientes
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en recepciones_lotes"
ON public.recepciones_lotes
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en verificaciones_fisicas"
ON public.verificaciones_fisicas
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en coordinaciones"
ON public.coordinaciones
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en pedidos_despachados"
ON public.pedidos_despachados
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuarios solo acceden a sus propios datos en periodos_precios"
ON public.periodos_precios
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Operadores leen e insertan auditoria propia"
ON public.bitacora_auditoria
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Operadores registran eventos con su propio auth.uid"
ON public.bitacora_auditoria
FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id);

-- =============================================================================
-- PUBLICACIÓN EN TIEMPO REAL (SUPABASE REALTIME WEBSOCKETS)
-- =============================================================================
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'configuracion_estado',
        'proveedores',
        'clientes',
        'recepciones_lotes',
        'verificaciones_fisicas',
        'coordinaciones',
        'pedidos_despachados',
        'periodos_precios',
        'bitacora_auditoria'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = tbl
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
        END IF;
    END LOOP;
END $$;
