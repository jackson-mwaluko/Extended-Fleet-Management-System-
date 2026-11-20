import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/settings.dart';
import '../../widgets/ui.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  bool _obscure = true;
  String? _error;

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_identifier.text.trim().isEmpty || _password.text.isEmpty) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final session = ref.read(sessionProvider);
      await session.login(_identifier.text, _password.text);
      await ref.read(languageProvider.notifier).restore(serverDefault: session.user?['language'] as String?);
    } catch (e) {
      HapticFeedback.heavyImpact();
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Forgot password: the same as the web sign-in page. An account with an email
  /// gets a reset link; drivers (no real email) have their TC / managers asked to
  /// reset it. POST /auth/forgot-password { identifier }.
  Future<void> _forgot() async {
    final tr = ref.read(trProvider);
    final box = TextEditingController(text: _identifier.text.trim());
    final sent = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        var busy = false;
        String? error;
        return StatefulBuilder(builder: (ctx, setLocal) {
          Future<void> send() async {
            final value = box.text.trim();
            if (value.length < 3) {
              setLocal(() => error = tr('Enter your email, username or truck number'));
              return;
            }
            setLocal(() { busy = true; error = null; });
            try {
              await ref.read(apiProvider).post('/auth/forgot-password', {'identifier': value});
              if (ctx.mounted) Navigator.pop(ctx, true);
            } catch (e) {
              setLocal(() { busy = false; error = e.toString(); });
            }
          }
          return AlertDialog(
            icon: const Icon(Iconsax.key, size: 30),
            title: Text(tr('Reset your password')),
            content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(tr('Enter the email, username or truck number you sign in with. If the account has an email we send a link to choose a new password; otherwise your coordinator or administrator is asked to reset it for you.'),
                  style: const TextStyle(fontSize: 13.5)),
              const SizedBox(height: 14),
              TextField(
                controller: box,
                autofocus: true,
                keyboardType: TextInputType.emailAddress,
                autocorrect: false,
                onSubmitted: (_) => busy ? null : send(),
                decoration: InputDecoration(labelText: tr('Email, username or truck number'), prefixIcon: const Icon(Iconsax.user, size: 20)),
              ),
              if (error != null) Padding(padding: const EdgeInsets.only(top: 10), child: AlertStrip(message: error!, tone: AlertTone.error)),
            ]),
            actions: [
              TextButton(onPressed: busy ? null : () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
              FilledButton(onPressed: busy ? null : send, child: Text(busy ? tr('Sending…') : tr('Reset password'))),
            ],
          );
        });
      },
    );
    box.dispose();
    if (sent != true || !mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Iconsax.tick_circle, color: Accents.green, size: 30),
        title: Text(tr('Request sent')),
        content: Text('${tr('If the account has an email, a reset link is on its way to it. It works once and expires in 30 minutes. Check spam if it does not arrive.')}\n\n'
            '${tr('Drivers and accounts without an email: your Transport Coordinator (or administrator) has been asked to reset your password. They will give you a temporary password to sign in with.')}'),
        actions: [FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Back to sign in')))],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final dark = scheme.brightness == Brightness.dark;
    // Fields sit on the white form card: give them the ground colour.
    InputDecoration field(String label, IconData icon, {Widget? suffix}) => InputDecoration(
          labelText: label,
          prefixIcon: Icon(icon, size: 20),
          suffixIcon: suffix,
          filled: true,
          fillColor: dark ? scheme.surfaceContainerHigh : AppTheme.ground,
        );

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      child: Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 440),
                child: AutofillGroup(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Align(
                      alignment: Alignment.centerRight,
                      child: SizedBox(
                        width: 120,
                        child: SlidingToggle<String>(
                          options: const ['en', 'sw'],
                          value: tr.lang,
                          label: (l) => l.toUpperCase(),
                          onChanged: (l) => ref.read(languageProvider.notifier).set(l),
                        ),
                      ),
                    ).animate().fadeIn(duration: 300.ms),
                    const SizedBox(height: 14),

                    // ---- spotlight: the mark, the name, one line of help
                    AuroraBackground(
                      borderRadius: BorderRadius.circular(32),
                      padding: const EdgeInsets.fromLTRB(22, 26, 22, 24),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const BrandMark(size: 64),
                        const SizedBox(height: 18),
                        Text('FleetOps', style: headingStyle(32, color: brand.onCard, letterSpacing: -1.2))
                            .animate()
                            .fadeIn(delay: 150.ms)
                            .slideY(begin: .4, end: 0, delay: 150.ms, duration: 550.ms, curve: Curves.easeOutBack),
                        const SizedBox(height: 4),
                        Text(tr('Sign in to your fleet'), style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: brand.onCard.withValues(alpha: .75)))
                            .animate()
                            .fadeIn(delay: 260.ms),
                      ]),
                    ).animateIn(0),
                    const SizedBox(height: 12),

                    // ---- form
                    Container(
                      padding: const EdgeInsets.fromLTRB(18, 20, 18, 18),
                      decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(28)),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        Text(tr('Welcome back'), style: headingStyle(20, color: scheme.onSurface)),
                        const SizedBox(height: 4),
                        Text(tr('Drivers sign in with the truck registration number.'), style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant)),
                        const SizedBox(height: 18),
                        TextField(
                          controller: _identifier,
                          autofillHints: const [AutofillHints.username],
                          // Emails stay lower-case; the server ignores case and spaces
                          // for truck numbers, so no forced capitals are needed.
                          keyboardType: TextInputType.emailAddress,
                          autocorrect: false,
                          enableSuggestions: false,
                          textInputAction: TextInputAction.next,
                          decoration: field(tr('Truck number or email'), Iconsax.user),
                        ).animateIn(2),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _password,
                          obscureText: _obscure,
                          autofillHints: const [AutofillHints.password],
                          textInputAction: TextInputAction.done,
                          onSubmitted: (_) => _submit(),
                          decoration: field(
                            tr('Password'),
                            Iconsax.lock,
                            suffix: IconButton(
                              tooltip: _obscure ? tr('Show password') : tr('Hide password'),
                              onPressed: () => setState(() => _obscure = !_obscure),
                              icon: AnimatedSwitcher(
                                duration: 200.ms,
                                transitionBuilder: (c, a) => ScaleTransition(scale: a, child: c),
                                child: Icon(_obscure ? Iconsax.eye : Iconsax.eye_slash, key: ValueKey(_obscure), size: 20),
                              ),
                            ),
                          ),
                        ).animateIn(3),
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton(onPressed: _busy ? null : _forgot, child: Text(tr('Forgot password?'), style: const TextStyle(fontWeight: FontWeight.w700))),
                        ),
                        AnimatedSize(
                          duration: 260.ms,
                          curve: Curves.easeOutCubic,
                          child: _error == null
                              ? const SizedBox(width: double.infinity)
                              : Padding(
                                  padding: const EdgeInsets.only(top: 12),
                                  child: AlertStrip(message: _error!, tone: AlertTone.error).animate().shakeX(hz: 4, amount: 4, duration: 400.ms),
                                ),
                        ),
                        const SizedBox(height: 8),
                        _SignInButton(busy: _busy, label: _busy ? tr('Signing in…') : tr('Sign in'), onPressed: _submit).animateIn(4),
                      ]),
                    ).animateIn(1),
                    const SizedBox(height: 18),
                    Text(
                      tr('Forgot your password? Tap "Forgot password?" above.'),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant),
                    ).animate().fadeIn(delay: 600.ms),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The accent "Sign in" pill; while signing in the arrow becomes a spinner.
class _SignInButton extends StatelessWidget {
  const _SignInButton({required this.busy, required this.label, required this.onPressed});
  final bool busy;
  final String label;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final accent = BrandColors.of(context).accent;
    return Semantics(
      button: true,
      enabled: !busy,
      child: Pressable(
        onTap: busy ? null : onPressed,
        child: AnimatedContainer(
          duration: 250.ms,
          height: 56,
          decoration: BoxDecoration(
            color: busy ? accent.withValues(alpha: .7) : accent,
            borderRadius: BorderRadius.circular(999),
            boxShadow: [BoxShadow(color: accent.withValues(alpha: .5), blurRadius: 22, offset: const Offset(0, 10), spreadRadius: -8)],
          ),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            Text(label, style: const TextStyle(color: AppTheme.ink, fontSize: 16, fontWeight: FontWeight.w800)),
            const SizedBox(width: 10),
            AnimatedSwitcher(
              duration: 200.ms,
              child: busy
                  ? const SizedBox(key: ValueKey('spin'), width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.4, color: AppTheme.ink))
                  : const Icon(Iconsax.arrow_right_1, key: ValueKey('go'), size: 19, color: AppTheme.ink),
            ),
          ]),
        ),
      ),
    );
  }
}
