-- One-to-one chats between any two staff members (mobile Chats).
ALTER TYPE "MessageThreadScope" ADD VALUE IF NOT EXISTS 'DIRECT';
