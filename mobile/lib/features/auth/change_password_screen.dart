import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/i18n.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../common/sync_status.dart';

/// Used both voluntarily (from the Me tab) and as a forced step: drivers get a
/// temporary password from their TC and must replace it on first sign-in.
class ChangePasswordScreen extends ConsumerStatefulWidget {
  const ChangePasswordScreen({super.key, this.forced = false});
  final bool forced;

  @override
  ConsumerState<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends ConsumerState<ChangePasswordScreen> {
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_next.text.length < 8) return setState(() => _error = tr('New password must be at least 8 characters'));
    if (_next.text != _confirm.text) return setState(() => _error = tr('Passwords do not match'));
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(sessionProvider).changePassword(_current.text, _next.text);
      if (!mounted) return;
      showMessage(context, tr('Password updated'));
      if (!widget.forced) Navigator.of(context).pop();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('Change password')),
        automaticallyImplyLeading: !widget.forced,
        actions: [if (widget.forced) TextButton(onPressed: () => confirmSignOut(context, ref), child: Text(tr('Sign out')))],
      ),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (widget.forced) ...[
          AlertStrip(
            tone: AlertTone.warning,
            message: tr('Change your temporary password to continue. Use the password you signed in with as your current password.'),
          ),
          const SizedBox(height: 16),
        ],
        TextField(controller: _current, obscureText: true, decoration: InputDecoration(labelText: tr('Current password'))),
        const SizedBox(height: 12),
        TextField(controller: _next, obscureText: true, decoration: InputDecoration(labelText: tr('New password'), helperText: tr('New password must be at least 8 characters'))),
        const SizedBox(height: 12),
        TextField(controller: _confirm, obscureText: true, decoration: InputDecoration(labelText: tr('Confirm new password'))),
        if (_error != null) ...[const SizedBox(height: 14), AlertStrip(message: _error!, tone: AlertTone.error)],
        const SizedBox(height: 20),
        FilledButton(onPressed: _busy ? null : _submit, child: Text(_busy ? tr('Saving…') : tr('Update password'))),
      ]),
    );
  }
}
