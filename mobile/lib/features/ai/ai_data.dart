import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/session.dart';
import '../shell/role_home.dart';

/// The FleetOps AI assistant on the phone: the same /ai/assistant API as the
/// web's "Ask AI". It answers read-only questions from the reports the user
/// may already open in one module, cites them, and lists data caveats. The
/// server decides whether it is on (key set, the Super Admin's settings, the
/// daily limit) and which reports each person can use; every question is audited.

/// The assistant's modules, as the server names them.
const aiModules = <String, String>{
  'overview': 'Whole business',
  'finance': 'Finance',
  'fleet': 'Fleet',
  'fuel': 'Fuel',
  'stores': 'Stores & Procurement',
  'compliance': 'Compliance',
  'sheq': 'SHEQ',
  'workshop': 'Workshop',
  'ict': 'ICT',
  'hr': 'HR & Payroll',
  'treasury': 'Treasury',
};

/// Which module a person's home belongs to (pure).
String aiModuleForPersona(Persona? p) => switch (p) {
      Persona.compliance => 'compliance',
      Persona.coordinator || Persona.opsManager || Persona.booking || Persona.roadPatrol => 'fleet',
      Persona.finance => 'finance',
      Persona.sheq => 'sheq',
      Persona.fuel => 'fuel',
      Persona.workshop => 'workshop',
      Persona.hr => 'hr',
      Persona.procurement => 'stores',
      _ => 'overview',
    };

/// The module the assistant opens in for this user (drivers have no persona).
/// Treasury officers (any Treasury ladder role) open in Treasury where the module is on.
String aiModuleFor(Session s) {
  if (s.role == 'DRIVER') return 'overview';
  if (s.role == 'TREASURY' && s.moduleOn('treasury')) return 'treasury';
  return aiModuleForPersona(personaFor(s));
}

/// GET /ai/assistant?module= — whether it is on here, today's use, and example questions.
final aiStatusProvider = FutureProvider.autoDispose.family<Json, String>((ref, module) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/ai/assistant', query: {'module': module}, cache: false));
});

/// One turn of a conversation.
class AiMessage {
  const AiMessage.user(this.content, {this.files = const []})
      : role = 'user',
        sources = const [],
        caveats = const [],
        quick = false,
        cached = false,
        question = null;
  const AiMessage.assistant(this.content, {this.sources = const [], this.caveats = const [], this.quick = false, this.cached = false, this.question})
      : role = 'assistant',
        files = const [];
  final String role;
  final String content;
  final List<Json> sources;
  final List<String> caveats;
  final List<AiFile> files;

  /// Answered straight from a report, without the AI (no cost, not counted).
  final bool quick;

  /// The answer the AI gave earlier to the same question, reused (no cost, not counted).
  final bool cached;

  /// The question an answer replied to, to ask the AI for more detail.
  final String? question;

  Json toHistory() => {'role': role, 'content': content};
}

/// A file attached to a question: a photo, a PDF, or a text or CSV file.
class AiFile {
  const AiFile(this.name, this.type, this.bytes);
  final String name;
  final String type;
  final Uint8List bytes;

  bool get isImage => type.startsWith('image/');
  Json toBody() => {'name': name, 'type': type, 'data': base64Encode(bytes)};
}

const aiMaxFiles = 3;
const aiMaxFileBytes = 5 * 1024 * 1024;
const _byExtension = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'webp': 'image/webp', 'gif': 'image/gif', 'pdf': 'application/pdf', 'csv': 'text/csv', 'txt': 'text/plain'};
const aiFileExtensions = ['pdf', 'csv', 'txt', 'png', 'jpg', 'jpeg', 'webp'];

/// The server's type for a file, from its name; null when it cannot be attached (pure).
String? aiFileType(String name) => _byExtension[name.split('.').last.toLowerCase()];

/// Why a file cannot be added to the ones already attached, or null (pure).
String? aiFileProblem(AiFile f, List<AiFile> attached) {
  if (attached.length >= aiMaxFiles) return 'Attach at most $aiMaxFiles files to one question.';
  if (f.bytes.length > aiMaxFileBytes) return '${f.name} is over 5 MB.';
  return null;
}

/// An answer split into text and [n] citations of known sources (pure).
List<Object> aiCitations(String text, List<Json> sources) {
  final known = {for (final s in sources) s.number('n')?.toInt()};
  final out = <Object>[];
  for (final part in text.splitMapJoin(RegExp(r'\[\d+\]'), onMatch: (m) => '\u0000${m[0]}\u0000', onNonMatch: (t) => t).split('\u0000')) {
    if (part.isEmpty) continue;
    final m = RegExp(r'^\[(\d+)\]$').firstMatch(part);
    final n = m == null ? null : int.parse(m[1]!);
    out.add(n != null && known.contains(n) ? n : part);
  }
  return out;
}

/// An answer's lines as paragraphs (a `String`) and "- " bullet lists (a `List<String>`) (pure).
List<Object> aiBlocks(String text) {
  final blocks = <Object>[];
  var closed = true;
  for (final raw in text.split('\n')) {
    final line = raw.trimRight();
    final bullet = RegExp(r'^\s*[-•*]\s+(.*)$').firstMatch(line);
    if (bullet != null) {
      if (blocks.isNotEmpty && blocks.last is List<String>) {
        (blocks.last as List<String>).add(bullet[1]!);
      } else {
        blocks.add(<String>[bullet[1]!]);
      }
      closed = false;
    } else if (line.trim().isNotEmpty) {
      if (blocks.isNotEmpty && blocks.last is String && !closed) {
        blocks[blocks.length - 1] = '${blocks.last} ${line.trim()}';
      } else {
        blocks.add(line.trim());
      }
      closed = false;
    } else {
      closed = true;
    }
  }
  return blocks;
}
