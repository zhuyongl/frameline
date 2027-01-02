Pod::Spec.new do |s|
  s.name           = 'FramelineVision'
  s.version        = '0.1.0'
  s.summary        = 'FrameLine on-device pose detection and scene embedding'
  s.description    = 'Apple Vision pose detection and offline TinyCLIP-8M INT8 retrieval using ONNX Runtime.'
  s.author         = 'FrameLine'
  s.homepage       = 'https://github.com/zhuyongl/frameline'
  s.license        = { :type => 'Apache-2.0' }
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'onnxruntime-objc', '1.24.3'
  s.resources = ['Resources/TinyCLIP-LICENSE.txt', 'Resources/tinyclip_8m_vision_int8.onnx'].select { |path| File.exist?(File.join(__dir__, path)) }
  s.frameworks = 'Vision', 'UIKit', 'ImageIO', 'CoreGraphics', 'Accelerate'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,mm,swift}'
end
