import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Edit2, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";

interface Props {
  staff: {
    user_id?: string | null;
    school_id: string;
    full_name: string;
    username?: string | null;
    phone?: string | null;
    tsc_number?: string | null;
  };
  kind: "teacher" | "hoi";
  onDone?: () => void;
}

export function StaffActions({ staff, kind, onDone }: Props) {
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [form, setForm] = useState({
    full_name: staff.full_name || "",
    username: staff.username || "",
    phone: staff.phone || "",
    tsc_number: staff.tsc_number || "",
  });

  const staffId = staff.user_id || null;

  async function handleSave() {
    if (!staffId) {
      toast.error("No user id for this staff member");
      return;
    }
    if (!form.full_name.trim()) {
      toast.error("Full name is required");
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          full_name: form.full_name.trim(),
          username: form.username.trim() || null,
          phone: form.phone.trim() || null,
        })
        .eq("id", staffId)
        .eq("school_id", staff.school_id);
      if (error) throw error;
      if (kind === "teacher") {
        const { error: teacherError } = await supabase
          .from("teachers")
          .update({
            full_name: form.full_name.trim(),
            phone: form.phone.trim() || null,
            tsc_number: form.tsc_number.trim() || null,
          })
          .eq("user_id", staffId)
          .eq("school_id", staff.school_id);
        if (teacherError) throw teacherError;
      }
      toast.success(`${kind === "hoi" ? "HOI" : "Teacher"} updated`);
      setEditOpen(false);
      onDone?.();
    } catch (e: any) {
      toast.error(e.message || "Failed to update");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!staffId) {
      toast.error("No user id for this staff member");
      return;
    }
    setDeleting(true);
    try {
      // Remove role first, then profile - keeps user_roles clean
      await supabase.from("user_roles").delete().eq("user_id", staffId);
      const { error } = await supabase
        .from("profiles")
        .delete()
        .eq("id", staffId)
        .eq("school_id", staff.school_id);
      if (error) throw error;
      toast.success(`${kind === "hoi" ? "HOI" : "Teacher"} removed`);
      setDeleteOpen(false);
      onDone?.();
    } catch (e: any) {
      toast.error(e.message || "Failed to delete");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setForm({
              full_name: staff.full_name || "",
              username: staff.username || "",
              phone: staff.phone || "",
              tsc_number: staff.tsc_number || "",
            });
            setEditOpen(true);
          }}
        >
          <Edit2 className="w-3.5 h-3.5 mr-1" /> Edit
        </Button>
        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleteOpen(true)}>
          <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
        </Button>
      </div>

      {/* EDIT */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit {kind === "hoi" ? "HOI" : "Teacher"}: {staff.full_name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div><Label>Full Name</Label><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></div>
            <div><Label>Username</Label><Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="e.g. john.kamau" /></div>
            <div><Label>Phone</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="07xxxxxxxx" /></div>
            <div><Label>TSC Number</Label><Input value={form.tsc_number} onChange={(e) => setForm({ ...form, tsc_number: e.target.value })} placeholder="e.g. 123456" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null} Save Changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DELETE CONFIRM */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {staff.full_name}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">This will remove this {kind === "hoi" ? "HOI" : "teacher"} from this school. This cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>{deleting ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null} Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
