import 'dart:async';
import 'dart:io';

import 'package:camera/camera.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';

/// The live check before a clock-in selfie: the person turns their head left
/// and right in front of the live camera, then faces it for the photo. A
/// printed photo or a picture held up on another phone cannot turn, so it never
/// passes. The same rule as the web clock-in window.

/// What the live check reports to the server with the selfie.
class LiveSelfie {
  const LiveSelfie(this.photo, this.liveness);
  final XFile photo;
  final Map<String, Object?> liveness;
}

/// One frame's verdict for the screen.
enum LiveStage { noFace, turning, faceCamera, ready }

/// The head-turn rule, kept apart from the camera so it can be tested.
/// [yaw] is ML Kit's head Euler Y angle in degrees: turning to the person's
/// left moves the face towards the right of the (unmirrored) frame.
class LiveCheck {
  LiveCheck({DateTime? now}) : startedAt = now ?? DateTime.now();

  static const turnedDegrees = 18.0;
  static const facingDegrees = 10.0;
  static const limit = Duration(seconds: 30);

  DateTime startedAt;
  final Set<String> done = <String>{};

  bool get passed => done.containsAll(const ['LEFT', 'RIGHT']);

  /// Feed one frame; null [yaw] means no usable face in it.
  LiveStage see(double? yaw, {DateTime? now}) {
    final t = now ?? DateTime.now();
    if (!passed && t.difference(startedAt) > limit) {
      // Too slow: start again.
      done.clear();
      startedAt = t;
    }
    if (yaw == null) return LiveStage.noFace;
    if (!passed) {
      if (yaw >= turnedDegrees) done.add('LEFT');
      if (yaw <= -turnedDegrees) done.add('RIGHT');
      return passed ? LiveStage.faceCamera : LiveStage.turning;
    }
    return yaw.abs() <= facingDegrees ? LiveStage.ready : LiveStage.faceCamera;
  }

  Map<String, Object?> report({DateTime? now}) => {
        'passed': passed,
        'steps': done.toList(),
        'method': 'HEAD_TURN',
        'ms': (now ?? DateTime.now()).difference(startedAt).inMilliseconds,
      };
}

/// Exactly one face, big enough, from a live frame (image width in the face's own orientation).
double? usableYaw(List<Face> faces, double imageWidth) {
  if (faces.length != 1) return null;
  final f = faces.first;
  if (imageWidth > 0 && f.boundingBox.width / imageWidth < 0.18) return null;
  return f.headEulerAngleY;
}

const _orientations = {
  DeviceOrientation.portraitUp: 0,
  DeviceOrientation.landscapeLeft: 90,
  DeviceOrientation.portraitDown: 180,
  DeviceOrientation.landscapeRight: 270,
};

/// A camera frame as ML Kit wants it (NV21 on Android, BGRA on iOS), or null.
InputImage? frameToInputImage(CameraImage image, CameraDescription camera, DeviceOrientation orientation) {
  final sensor = camera.sensorOrientation;
  InputImageRotation? rotation;
  if (Platform.isIOS) {
    rotation = InputImageRotationValue.fromRawValue(sensor);
  } else {
    final turn = _orientations[orientation];
    if (turn == null) return null;
    final degrees = camera.lensDirection == CameraLensDirection.front ? (sensor + turn) % 360 : (sensor - turn + 360) % 360;
    rotation = InputImageRotationValue.fromRawValue(degrees);
  }
  if (rotation == null) return null;
  final format = InputImageFormatValue.fromRawValue(image.format.raw as int);
  if (format == null || (Platform.isAndroid && format != InputImageFormat.nv21) || (Platform.isIOS && format != InputImageFormat.bgra8888)) return null;
  if (image.planes.length != 1) return null;
  final plane = image.planes.first;
  return InputImage.fromBytes(
    bytes: plane.bytes,
    metadata: InputImageMetadata(
      size: Size(image.width.toDouble(), image.height.toDouble()),
      rotation: rotation,
      format: format,
      bytesPerRow: plane.bytesPerRow,
    ),
  );
}

/// Opens the live check; returns the selfie and its report, or null if cancelled.
Future<LiveSelfie?> openLiveSelfie(BuildContext context) =>
    Navigator.of(context).push<LiveSelfie>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => const LiveSelfieScreen()));

class LiveSelfieScreen extends ConsumerStatefulWidget {
  const LiveSelfieScreen({super.key});

  @override
  ConsumerState<LiveSelfieScreen> createState() => _LiveSelfieScreenState();
}

class _LiveSelfieScreenState extends ConsumerState<LiveSelfieScreen> {
  CameraController? _camera;
  CameraDescription? _lens;
  final _detector = FaceDetector(options: FaceDetectorOptions(performanceMode: FaceDetectorMode.fast, minFaceSize: 0.15));
  final _check = LiveCheck();
  LiveStage _stage = LiveStage.noFace;
  String? _error;
  bool _busy = false;
  bool _taking = false;
  DateTime _lastFrame = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    try {
      final cameras = await availableCameras();
      _lens = cameras.firstWhere((c) => c.lensDirection == CameraLensDirection.front, orElse: () => throw StateError('no front camera'));
      final controller = CameraController(
        _lens!,
        ResolutionPreset.medium,
        enableAudio: false,
        imageFormatGroup: Platform.isAndroid ? ImageFormatGroup.nv21 : ImageFormatGroup.bgra8888,
      );
      await controller.initialize();
      if (!mounted) { await controller.dispose(); return; }
      setState(() => _camera = controller);
      _check.startedAt = DateTime.now();
      await controller.startImageStream(_onFrame);
    } on CameraException catch (e) {
      if (mounted) setState(() => _error = e.code == 'CameraAccessDenied' ? 'The camera is blocked for this app. Allow the camera in the phone settings.' : 'The camera could not be started.');
    } catch (_) {
      if (mounted) setState(() => _error = 'The camera could not be started.');
    }
  }

  Future<void> _onFrame(CameraImage image) async {
    final now = DateTime.now();
    if (_busy || _taking || now.difference(_lastFrame) < const Duration(milliseconds: 180)) return;
    _busy = true;
    _lastFrame = now;
    try {
      final controller = _camera;
      final input = controller == null ? null : frameToInputImage(image, _lens!, controller.value.deviceOrientation);
      if (input == null) return;
      final faces = await _detector.processImage(input);
      final rotated = input.metadata?.rotation == InputImageRotation.rotation90deg || input.metadata?.rotation == InputImageRotation.rotation270deg;
      final width = (rotated ? image.height : image.width).toDouble();
      final stage = _check.see(usableYaw(faces, width), now: now);
      if (mounted && stage != _stage) setState(() => _stage = stage);
    } catch (e) {
      if (kDebugMode) debugPrint('live check frame: $e');
    } finally {
      _busy = false;
    }
  }

  Future<void> _take() async {
    final controller = _camera;
    if (controller == null || _stage != LiveStage.ready || _taking) return;
    setState(() => _taking = true);
    try {
      final report = _check.report();
      await controller.stopImageStream();
      final photo = await controller.takePicture();
      if (mounted) Navigator.of(context).pop(LiveSelfie(photo, report));
    } catch (_) {
      if (!mounted) return;
      setState(() { _taking = false; _error = 'The photo could not be taken. Try again.'; });
    }
  }

  @override
  void dispose() {
    final c = _camera;
    _camera = null;
    if (c != null) {
      if (c.value.isStreamingImages) c.stopImageStream().catchError((_) {});
      c.dispose();
    }
    _detector.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final c = _camera;
    final instruction = switch (_stage) {
      LiveStage.noFace => tr('Put your face inside the oval'),
      LiveStage.turning => _check.done.isEmpty
          ? tr('Turn your head slowly left and right')
          : _check.done.contains('LEFT') ? tr('Good. Now turn your head to the right') : tr('Good. Now turn your head to the left'),
      LiveStage.faceCamera => tr('Now look straight at the camera'),
      LiveStage.ready => tr('Live check passed. Take the selfie.'),
    };
    final ready = _stage == LiveStage.ready && !_taking;
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white, title: Text(tr('Live selfie'))),
      body: _error != null
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(tr(_error!), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white))))
          : c == null || !c.value.isInitialized
              ? const Center(child: CircularProgressIndicator())
              : Stack(fit: StackFit.expand, children: [
                  Center(child: CameraPreview(c)),
                  IgnorePointer(
                    child: Center(
                      child: FractionallySizedBox(
                        widthFactor: 0.68,
                        heightFactor: 0.5,
                        child: DecoratedBox(
                          decoration: ShapeDecoration(
                            shape: OvalBorder(side: BorderSide(color: ready ? Colors.greenAccent : _check.passed ? Colors.amber : Colors.white70, width: 3)),
                          ),
                        ),
                      ),
                    ),
                  ),
                  Positioned(
                    left: 16, right: 16, bottom: 24,
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                        decoration: BoxDecoration(color: Colors.black.withValues(alpha: 0.6), borderRadius: BorderRadius.circular(14)),
                        child: Text(instruction, key: const Key('live-instruction'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16)),
                      ),
                      const SizedBox(height: 10),
                      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                        for (final side in const ['LEFT', 'RIGHT'])
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            child: Chip(
                              avatar: Icon(_check.done.contains(side) ? Iconsax.tick_circle : Iconsax.arrow_swap_horizontal, size: 16),
                              label: Text(side == 'LEFT' ? tr('Turn left') : tr('Turn right')),
                            ),
                          ),
                      ]),
                      const SizedBox(height: 10),
                      SizedBox(
                        width: double.infinity,
                        child: FilledButton.icon(
                          onPressed: ready ? _take : null,
                          icon: const Icon(Iconsax.camera),
                          label: Text(_taking ? tr('Taking…') : tr('Take selfie')),
                        ),
                      ),
                    ]),
                  ),
                ]),
    );
  }
}
