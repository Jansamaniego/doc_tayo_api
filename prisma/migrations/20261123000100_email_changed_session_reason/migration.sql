-- Phase 4: sessions ended by a completed email change (plans/03 §6.4).
ALTER TYPE "session_revoked_reason" ADD VALUE 'email_changed';
