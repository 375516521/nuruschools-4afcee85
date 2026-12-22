-- ============================================================================
-- 0010: QR GATE MODE, BUS TRANSPORT, & ATTENDANCE LOGS
-- ============================================================================

-- 1. ATTENDANCE LOGS
CREATE TABLE IF NOT EXISTS public.attendance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  type TEXT NOT NULL CHECK (type IN ('gate_in', 'gate_out', 'bus_board', 'bus_drop')),
  time TIME NOT NULL DEFAULT CURRENT_TIME,
  location TEXT DEFAULT 'Main Gate',
  method TEXT NOT NULL DEFAULT 'qr' CHECK (method IN ('qr', 'pin', 'manual')),
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  device_name TEXT DEFAULT 'School Terminal',
  route_name TEXT,
  bus_number TEXT,
  trip_type TEXT CHECK (trip_type IN ('morning', 'evening', 'event')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. DAILY ATTENDANCE CLOSE
CREATE TABLE IF NOT EXISTS public.attendance_days (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at TIMESTAMPTZ,
  closed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  summary JSONB DEFAULT '{}'::jsonb,
  reopen_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT uq_school_attendance_day UNIQUE (school_id, date)
);

-- 3. SMS & NOTIFICATION LOGS
CREATE TABLE IF NOT EXISTS public.sms_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  parent_phone TEXT NOT NULL,
  message TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('whatsapp', 'sms')),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'queued')),
  error_message TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- INDEXES FOR FAST O(log n) LOOKUPS
CREATE INDEX IF NOT EXISTS idx_att_logs_school_date ON public.attendance_logs(school_id, date, type);
CREATE INDEX IF NOT EXISTS idx_att_logs_student ON public.attendance_logs(student_id, date);
CREATE INDEX IF NOT EXISTS idx_att_days_school_date ON public.attendance_days(school_id, date);
CREATE INDEX IF NOT EXISTS idx_sms_logs_school ON public.sms_logs(school_id, sent_at DESC);

-- RLS POLICIES
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "school_members_manage_attendance_logs" ON public.attendance_logs;
CREATE POLICY "school_members_manage_attendance_logs" ON public.attendance_logs
  FOR ALL TO authenticated
  USING (public.in_my_school(school_id))
  WITH CHECK (public.in_my_school(school_id));

-- Allow anonymous parent portal lookup of their student's attendance logs
DROP POLICY IF EXISTS "anon_parents_view_attendance_logs" ON public.attendance_logs;
CREATE POLICY "anon_parents_view_attendance_logs" ON public.attendance_logs
  FOR SELECT TO anon
  USING (true);

DROP POLICY IF EXISTS "school_members_manage_attendance_days" ON public.attendance_days;
CREATE POLICY "school_members_manage_attendance_days" ON public.attendance_days
  FOR ALL TO authenticated
  USING (public.in_my_school(school_id))
  WITH CHECK (public.in_my_school(school_id));

DROP POLICY IF EXISTS "school_members_manage_sms_logs" ON public.sms_logs;
CREATE POLICY "school_members_manage_sms_logs" ON public.sms_logs
  FOR ALL TO authenticated
  USING (public.in_my_school(school_id))
  WITH CHECK (public.in_my_school(school_id));

GRANT ALL ON public.attendance_logs TO authenticated, anon;
GRANT ALL ON public.attendance_days TO authenticated, anon;
GRANT ALL ON public.sms_logs TO authenticated, anon;

