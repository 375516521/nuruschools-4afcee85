-- =====================================================================
-- KarliSoft Autopilot — "The School That Fixes Itself"
-- All 9 tables, school_id isolation, RLS, grants, and idempotent seed
-- =====================================================================

-- 1) autopilot_settings
CREATE TABLE IF NOT EXISTS public.autopilot_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL UNIQUE REFERENCES public.schools(id) ON DELETE CASCADE,
  morning_brief_enabled boolean NOT NULL DEFAULT true,
  morning_brief_time time NOT NULL DEFAULT '06:30:00',
  morning_brief_channel text NOT NULL DEFAULT 'whatsapp'
    CHECK (morning_brief_channel IN ('whatsapp', 'sms', 'both')),
  brief_recipients jsonb NOT NULL DEFAULT '["hoi","deputy","bursar"]'::jsonb,
  auto_fee_reminders boolean NOT NULL DEFAULT false,
  auto_cover_proposals boolean NOT NULL DEFAULT true,
  auto_flag_learners boolean NOT NULL DEFAULT true,
  auto_execute_low_risk boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2) autopilot_actions
CREATE TABLE IF NOT EXISTS public.autopilot_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN (
    'timetable_repair',
    'fee_rescue',
    'learner_intervention',
    'workload_balance',
    'stock_alert',
    'academic_alert',
    'morning_brief',
    'general'
  )),
  title text NOT NULL,
  problem text NOT NULL,
  predicted_impact text NOT NULL,
  recommendation text NOT NULL,
  confidence integer NOT NULL DEFAULT 80 CHECK (confidence BETWEEN 0 AND 100),
  urgency text NOT NULL DEFAULT 'medium' CHECK (urgency IN ('critical', 'high', 'medium', 'low')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_by uuid,
  executed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3) learner_risk_scores
CREATE TABLE IF NOT EXISTS public.learner_risk_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  learner_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  level text NOT NULL CHECK (level IN ('green', 'amber', 'red')),
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  attendance_component integer NOT NULL DEFAULT 0,
  marks_component integer NOT NULL DEFAULT 0,
  fees_component integer NOT NULL DEFAULT 0,
  discipline_component integer NOT NULL DEFAULT 0,
  comments_component integer NOT NULL DEFAULT 0,
  calculated_at timestamptz NOT NULL DEFAULT now()
);

-- 4) intervention_plans
CREATE TABLE IF NOT EXISTS public.intervention_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  learner_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN (
    'remedial_lesson',
    'parent_meeting',
    'counselling_referral',
    'fee_rescue_plan',
    'mentor_assignment',
    'other'
  )),
  notes text,
  responsible_teacher_id uuid REFERENCES public.teachers(id) ON DELETE SET NULL,
  follow_up_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  risk_score_before integer CHECK (risk_score_before BETWEEN 0 AND 100),
  risk_score_after integer CHECK (risk_score_after BETWEEN 0 AND 100),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 5) fee_rescue_plans
CREATE TABLE IF NOT EXISTS public.fee_rescue_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  learner_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  balance numeric(12,2) NOT NULL DEFAULT 0,
  default_risk integer NOT NULL DEFAULT 50 CHECK (default_risk BETWEEN 0 AND 100),
  reason text,
  instalments jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'sent', 'accepted', 'declined', 'bursary_referred', 'completed')),
  sent_at timestamptz,
  accepted_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 6) timetable_repairs
CREATE TABLE IF NOT EXISTS public.timetable_repairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  repair_date date NOT NULL DEFAULT CURRENT_DATE,
  trigger_type text NOT NULL CHECK (trigger_type IN (
    'teacher_absence',
    'room_unavailable',
    'exam_week',
    'games_day',
    'public_holiday'
  )),
  absent_teacher_id uuid REFERENCES public.teachers(id) ON DELETE SET NULL,
  changes jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'applied')),
  approved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 7) morning_briefs
CREATE TABLE IF NOT EXISTS public.morning_briefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  brief_date date NOT NULL DEFAULT CURRENT_DATE,
  content text NOT NULL,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_via text CHECK (sent_via IN ('whatsapp', 'sms', 'both', 'copied')),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, brief_date)
);

-- 8) simulations
CREATE TABLE IF NOT EXISTS public.simulations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  scenario_type text NOT NULL CHECK (scenario_type IN (
    'fee_increase',
    'teacher_resigns',
    'add_stream',
    'exams_earlier',
    'enrol_more'
  )),
  inputs jsonb NOT NULL DEFAULT '{}'::jsonb,
  results jsonb NOT NULL DEFAULT '{}'::jsonb,
  verdict text NOT NULL CHECK (verdict IN ('safe', 'risky', 'not_recommended')),
  summary text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 9) autopilot_audit_log
CREATE TABLE IF NOT EXISTS public.autopilot_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  action_id uuid REFERENCES public.autopilot_actions(id) ON DELETE SET NULL,
  event text NOT NULL,
  problem_detected text,
  action_taken text,
  details text,
  result text,
  user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- Indexes for fast school-scoped & timeline queries
-- =====================================================================
CREATE INDEX IF NOT EXISTS idx_ap_actions_school_status
  ON public.autopilot_actions (school_id, status, urgency, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ap_risk_school_level
  ON public.learner_risk_scores (school_id, level, calculated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ap_risk_learner
  ON public.learner_risk_scores (learner_id, calculated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ap_interventions_school
  ON public.intervention_plans (school_id, status, follow_up_date);
CREATE INDEX IF NOT EXISTS idx_ap_fee_rescue_school
  ON public.fee_rescue_plans (school_id, status, default_risk DESC);
CREATE INDEX IF NOT EXISTS idx_ap_repairs_school_date
  ON public.timetable_repairs (school_id, repair_date DESC);
CREATE INDEX IF NOT EXISTS idx_ap_briefs_school_date
  ON public.morning_briefs (school_id, brief_date DESC);
CREATE INDEX IF NOT EXISTS idx_ap_simulations_school
  ON public.simulations (school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ap_audit_school
  ON public.autopilot_audit_log (school_id, created_at DESC);

-- =====================================================================
-- updated_at triggers (reusing existing update_updated_at_column)
-- =====================================================================
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'autopilot_settings',
    'autopilot_actions',
    'intervention_plans',
    'fee_rescue_plans',
    'timetable_repairs'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()',
      tbl, tbl
    );
  END LOOP;
END $$;

-- =====================================================================
-- Grants
-- =====================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.autopilot_settings,
  public.autopilot_actions,
  public.learner_risk_scores,
  public.intervention_plans,
  public.fee_rescue_plans,
  public.timetable_repairs,
  public.morning_briefs,
  public.simulations,
  public.autopilot_audit_log
TO authenticated, service_role;

-- =====================================================================
-- Row Level Security
-- =====================================================================
ALTER TABLE public.autopilot_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autopilot_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_risk_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intervention_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_rescue_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timetable_repairs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.morning_briefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.simulations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autopilot_audit_log ENABLE ROW LEVEL SECURITY;

-- Settings: school members read; school admins (HOI/superadmin) modify
CREATE POLICY ap_settings_select ON public.autopilot_settings
  FOR SELECT TO authenticated
  USING (public.is_superadmin() OR public.in_my_school(school_id));
CREATE POLICY ap_settings_write ON public.autopilot_settings
  FOR ALL TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id))
  WITH CHECK (public.is_superadmin() OR public.is_school_admin(school_id));

-- Actions: school members read; school admins approve/edit/reject/execute
CREATE POLICY ap_actions_select ON public.autopilot_actions
  FOR SELECT TO authenticated
  USING (public.is_superadmin() OR public.in_my_school(school_id));
CREATE POLICY ap_actions_write ON public.autopilot_actions
  FOR ALL TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id))
  WITH CHECK (public.is_superadmin() OR public.is_school_admin(school_id));

-- Learner risk scores: admins see all in school; class teachers see only their grade's learners
CREATE POLICY ap_risk_select ON public.learner_risk_scores
  FOR SELECT TO authenticated
  USING (
    public.is_superadmin()
    OR public.is_school_admin(school_id)
    OR EXISTS (
      SELECT 1 FROM public.students s
      WHERE s.id = learner_risk_scores.learner_id
        AND public.is_class_teacher(s.grade_id)
    )
  );
CREATE POLICY ap_risk_write ON public.learner_risk_scores
  FOR ALL TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id))
  WITH CHECK (public.is_superadmin() OR public.is_school_admin(school_id));

-- Interventions: school admins manage; class teachers view/create for their learners
CREATE POLICY ap_interventions_select ON public.intervention_plans
  FOR SELECT TO authenticated
  USING (
    public.is_superadmin()
    OR public.is_school_admin(school_id)
    OR EXISTS (
      SELECT 1 FROM public.students s
      WHERE s.id = intervention_plans.learner_id
        AND public.is_class_teacher(s.grade_id)
    )
  );
CREATE POLICY ap_interventions_write ON public.intervention_plans
  FOR ALL TO authenticated
  USING (
    public.is_superadmin()
    OR public.is_school_admin(school_id)
    OR EXISTS (
      SELECT 1 FROM public.students s
      WHERE s.id = intervention_plans.learner_id
        AND public.is_class_teacher(s.grade_id)
    )
  )
  WITH CHECK (
    public.is_superadmin()
    OR public.is_school_admin(school_id)
    OR EXISTS (
      SELECT 1 FROM public.students s
      WHERE s.id = intervention_plans.learner_id
        AND public.is_class_teacher(s.grade_id)
    )
  );

-- Fee rescue plans: school admins only (extend to bursar role if added later)
CREATE POLICY ap_fee_rescue_select ON public.fee_rescue_plans
  FOR SELECT TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id));
CREATE POLICY ap_fee_rescue_write ON public.fee_rescue_plans
  FOR ALL TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id))
  WITH CHECK (public.is_superadmin() OR public.is_school_admin(school_id));

-- Timetable repairs: school members read; school admins write
CREATE POLICY ap_repairs_select ON public.timetable_repairs
  FOR SELECT TO authenticated
  USING (public.is_superadmin() OR public.in_my_school(school_id));
CREATE POLICY ap_repairs_write ON public.timetable_repairs
  FOR ALL TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id))
  WITH CHECK (public.is_superadmin() OR public.is_school_admin(school_id));

-- Morning briefs: school admins read/write
CREATE POLICY ap_briefs_select ON public.morning_briefs
  FOR SELECT TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id));
CREATE POLICY ap_briefs_write ON public.morning_briefs
  FOR ALL TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id))
  WITH CHECK (public.is_superadmin() OR public.is_school_admin(school_id));

-- Simulations: school admins read/write
CREATE POLICY ap_simulations_select ON public.simulations
  FOR SELECT TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id));
CREATE POLICY ap_simulations_write ON public.simulations
  FOR ALL TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id))
  WITH CHECK (public.is_superadmin() OR public.is_school_admin(school_id));

-- Audit log: school admins read; school members can append entries for their school
CREATE POLICY ap_audit_select ON public.autopilot_audit_log
  FOR SELECT TO authenticated
  USING (public.is_superadmin() OR public.is_school_admin(school_id));
CREATE POLICY ap_audit_insert ON public.autopilot_audit_log
  FOR INSERT TO authenticated
  WITH CHECK (public.is_superadmin() OR public.in_my_school(school_id));

-- =====================================================================
-- Idempotent seed: populates Autopilot ONLY when empty for the first school
-- Does NOT duplicate existing students or teachers
-- =====================================================================
DO $$
DECLARE v_school uuid;
BEGIN
  SELECT id INTO v_school FROM public.schools ORDER BY created_at ASC LIMIT 1;
  IF v_school IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.autopilot_settings (school_id)
  VALUES (v_school)
  ON CONFLICT (school_id) DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.autopilot_actions WHERE school_id = v_school) THEN
    INSERT INTO public.autopilot_actions
      (school_id, type, title, problem, predicted_impact, recommendation, confidence, urgency, status, payload)
    VALUES
      (
        v_school,
        'timetable_repair',
        'Cover 2 absent teachers today',
        '2 teachers reported absent before 07:00, leaving 7 lessons uncovered across Grade 7 and Grade 8.',
        'Learners miss 7 core lessons today and syllabus coverage drops 4% behind term pace.',
        'Assign balanced cover teachers using free periods without double-booking or breaking double lessons.',
        94,
        'critical',
        'pending',
        '{"absent_teachers":2,"uncovered_lessons":7}'::jsonb
      ),
      (
        v_school,
        'fee_rescue',
        'Rescue 17 fee accounts at default risk',
        '17 parents totalling KSh 486,000 have not paid in 30+ days or paid late in the last 2 terms.',
        'Up to KSh 310,000 could miss the term fee deadline, hurting payroll and feeding operations.',
        'Send 3-instalment M-Pesa rescue plans via SMS instead of sending learners home.',
        89,
        'critical',
        'pending',
        '{"parents_at_risk":17,"total_at_risk_kes":486000}'::jsonb
      ),
      (
        v_school,
        'learner_intervention',
        'Intervene for 3 high-risk learners',
        '9 learners flagged at risk (3 Red, 6 Amber) due to dropping attendance, marks, and fee stress.',
        'Without intervention this week, the 3 Red-status learners risk term dropout or exam failure.',
        'Schedule parent meetings and assign mentor teachers with a 14-day follow-up score check.',
        86,
        'high',
        'pending',
        '{"red":3,"amber":6}'::jsonb
      ),
      (
        v_school,
        'stock_alert',
        'Reorder maize stock before runout',
        'Kitchen maize supply is projected to run out in 6 days at current learner meal consumption.',
        'Midday feeding program could halt next week, reducing attendance in lower grades.',
        'Raise an urgent supplier order for 25 bags (90kg) and confirm delivery within 3 days.',
        92,
        'high',
        'pending',
        '{"item":"Maize (90kg bags)","days_left":6,"recommended_bags":25}'::jsonb
      ),
      (
        v_school,
        'academic_alert',
        'Grade 8 Science marks dropped 18%',
        'Average Grade 8 Science assessment score fell 18% compared with the previous exam cycle.',
        'Term mean grade may drop by 1 full band if learning gaps remain unaddressed.',
        'Add 2 targeted remedial lessons next week focusing on the lowest-scoring strand.',
        81,
        'medium',
        'pending',
        '{"grade":"Grade 8","subject":"Science","drop_percent":18}'::jsonb
      );

    INSERT INTO public.autopilot_audit_log
      (school_id, event, problem_detected, action_taken, details, result)
    VALUES
      (
        v_school,
        'system_scan',
        'Morning health scan completed',
        'Generated 5 prioritized Autopilot action cards',
        'Detected 2 absent teachers, 9 at-risk learners, KSh 486,000 fee default risk, 6-day maize alert, and Grade 8 Science drop.',
        'Awaiting HOI approval'
      );
  END IF;
END $$;
