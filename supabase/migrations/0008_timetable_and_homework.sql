-- 1. Timetable Settings (Per School)
CREATE TABLE IF NOT EXISTS public.timetable_settings (
  school_id UUID PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
  days_per_week INTEGER NOT NULL DEFAULT 5, -- 5 (Mon-Fri) or 6 (Mon-Sat)
  periods_per_day INTEGER NOT NULL DEFAULT 8,
  lesson_duration INTEGER NOT NULL DEFAULT 40, -- minutes
  start_time TIME NOT NULL DEFAULT '08:00:00',
  break_start TIME NOT NULL DEFAULT '10:30:00',
  break_end TIME NOT NULL DEFAULT '11:00:00',
  lunch_start TIME NOT NULL DEFAULT '13:00:00',
  lunch_end TIME NOT NULL DEFAULT '14:00:00',
  max_weekly_load INTEGER NOT NULL DEFAULT 27,
  min_weekly_load INTEGER NOT NULL DEFAULT 18,
  max_daily_load INTEGER NOT NULL DEFAULT 6,
  morning_subjects TEXT[] DEFAULT ARRAY['Mathematics', 'English', 'Integrated Science'],
  afternoon_subjects TEXT[] DEFAULT ARRAY['Physical Education', 'Creative Arts', 'Music'],
  allow_double_science BOOLEAN NOT NULL DEFAULT true,
  class_subject_lessons JSONB DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Timetable Slots (Generated & Editable)
CREATE TABLE IF NOT EXISTS public.timetable_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES public.grades(id) ON DELETE CASCADE,
  day VARCHAR(10) NOT NULL, -- 'Monday', 'Tuesday', etc.
  period INTEGER NOT NULL, -- 1 to periods_per_day
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT uq_class_slot UNIQUE (school_id, class_id, day, period),
  CONSTRAINT uq_teacher_slot UNIQUE (school_id, teacher_id, day, period)
);

-- 3. Homework / E-Learning Assignments
CREATE TABLE IF NOT EXISTS public.homework (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES public.grades(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  title VARCHAR(255) NOT NULL,
  instructions TEXT NOT NULL,
  attachment_url TEXT,
  due_date TIMESTAMPTZ NOT NULL,
  max_marks INTEGER NOT NULL DEFAULT 20,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 4. Homework Submissions & Marking
CREATE TABLE IF NOT EXISTS public.homework_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  homework_id UUID NOT NULL REFERENCES public.homework(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  submission_url TEXT,
  submission_text TEXT,
  submitted_at TIMESTAMPTZ DEFAULT now(),
  marks NUMERIC(4, 1) CHECK (marks >= 0 AND marks <= 20),
  comment TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'graded', 'late')),
  CONSTRAINT uq_student_homework UNIQUE (homework_id, student_id)
);

-- Indexes for optimal O(log n) lookups
CREATE INDEX IF NOT EXISTS idx_slots_school_class ON public.timetable_slots (school_id, class_id);
CREATE INDEX IF NOT EXISTS idx_slots_school_teacher ON public.timetable_slots (school_id, teacher_id);
CREATE INDEX IF NOT EXISTS idx_homework_school_class ON public.homework (school_id, class_id);
CREATE INDEX IF NOT EXISTS idx_submissions_homework ON public.homework_submissions (homework_id);

-- Enable Row Level Security (RLS)
ALTER TABLE public.timetable_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timetable_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homework ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homework_submissions ENABLE ROW LEVEL SECURITY;

-- Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.timetable_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.timetable_slots TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.homework TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.homework_submissions TO authenticated;

-- Policies
CREATE POLICY "School members can access timetable_settings" ON public.timetable_settings
  FOR ALL USING (school_id IN (SELECT school_id FROM public.profiles WHERE id = auth.uid()));

CREATE POLICY "School members can access timetable_slots" ON public.timetable_slots
  FOR ALL USING (school_id IN (SELECT school_id FROM public.profiles WHERE id = auth.uid()));

CREATE POLICY "School members can access homework" ON public.homework
  FOR ALL USING (school_id IN (SELECT school_id FROM public.profiles WHERE id = auth.uid()));

CREATE POLICY "School members can access homework_submissions" ON public.homework_submissions
  FOR ALL USING (
    homework_id IN (
      SELECT id FROM public.homework WHERE school_id IN (
        SELECT school_id FROM public.profiles WHERE id = auth.uid()
      )
    )
  );

-- Allow public read for parent portal access
GRANT SELECT ON public.homework TO anon;
GRANT SELECT, INSERT, UPDATE ON public.homework_submissions TO anon;
CREATE POLICY "Public parent portal view homework" ON public.homework FOR SELECT TO anon USING (true);
CREATE POLICY "Public parent portal submissions" ON public.homework_submissions FOR ALL TO anon USING (true);

