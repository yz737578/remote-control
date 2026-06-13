const { io } = require('socket.io-client');
const si = require('systeminformation');
const { exec, execSync } = require('child_process');
const os = require('os');
const wol = require('wake_on_lan');
const screenshot = require('screenshot-desktop');

// FFI for direct Windows API calls (much faster than PowerShell)
let ffi, ref, user32;
try {
  ffi = require('ffi-napi');
  ref = require('ref-napi');
  
  // Define Windows API functions
  user32 = ffi.Library('user32', {
    'SetCursorPos': ['bool', ['int', 'int']],
    'mouse_event': ['void', ['uint', 'uint', 'uint', 'uint', 'int']],
    'GetSystemMetrics': ['int', ['int']]
  });
  console.log('✅ FFI加载成功，使用直接API调用');
} catch (e) {
  console.log('⚠️ FFI加载失败，将使用PowerShell备用方案:', e.message);
  user32 = null;
}

// 服务器配置
// const SERVER_URL = 'http://3.52.2.70:3000';
const SERVER_URL = 'http://192.168.10.106:3000';
const CLIENT_SECRET = 'remote-control-client-secret';
console.log(`🔌 启动远程控制客户端...`);
console.log(`📡 连接到服务器: ${SERVER_URL}`);

// 屏幕共享状态
let isScreenSharing = false;
let screenShareInterval = null;
const SCREEN_SHARE_FPS = 5; // 屏幕共享帧率

// 连接到服务器（使用客户端密钥认证）
const socket = io(SERVER_URL, {
  auth: {
    clientSecret: CLIENT_SECRET
  }
});

// 获取本机信息
async function getClientInfo() {
  try {
    const [networkInterfaces, system] = await Promise.all([
      si.networkInterfaces(),
      si.system()
    ]);

    // 获取所有可用的IPv4地址
    let ipAddresses = [];
    const interfaces = os.networkInterfaces();
    for (const interfaceName in interfaces) {
      const iface = interfaces[interfaceName];
      for (const alias of iface) {
        if (alias.family === 'IPv4' && !alias.internal && !ipAddresses.includes(alias.address)) {
          ipAddresses.push(alias.address);
        }
      }
    }
    // 如果没有找到IP地址，使用默认值
    if (ipAddresses.length === 0) {
      ipAddresses.push('0.0.0.0');
    }

    // 获取MAC地址
    let macAddress = '00:00:00:00:00:00';
    if (networkInterfaces && networkInterfaces.length > 0) {
      for (const iface of networkInterfaces) {
        if (iface.mac && iface.mac !== '00:00:00:00:00:00' && iface.iface !== 'lo') {
          macAddress = iface.mac;
          break;
        }
      }
    }

    return {
      ipAddresses,
      macAddress,
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      osType: os.type(),
      osVersion: os.release(),
      systemManufacturer: system.manufacturer,
      systemModel: system.model,
      cpuCount: os.cpus().length
    };
  } catch (error) {
    console.error('❌ 获取客户端信息失败:', error);
    return {
      ipAddresses: ['0.0.0.0'],
      macAddress: '00:00:00:00:00:00',
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      osType: os.type(),
      osVersion: os.release()
    };
  }
}

// 执行命令
function executeCommand(command, appPath) {
  console.log(`📦 收到指令: ${command}`);
  
  switch (command) {
    case 'open-app':
      if (appPath) {
        openApplication(appPath);
      } else {
        console.error('❌ 打开应用程序失败: 应用路径未提供');
      }
      break;
    case 'open-url':
      if (appPath) {
        openUrl(appPath);
      } else {
        console.error('❌ 打开网页失败: 网页地址未提供');
      }
      break;
    case 'shutdown':
      shutdownSystem();
      break;
    case 'restart':
      restartSystem();
      break;
    default:
      console.warn(`⚠️ 未知指令: ${command}`);
  }
}

// 打开应用程序
function openApplication(appPath) {
  console.log(`🚀 打开应用程序: ${appPath}`);
  
  try {
    let command = '';
    let args = [];
    
    if (os.platform() === 'win32') {
      // Windows 平台
      command = 'cmd';
      args = ['/c', appPath];
    } else if (os.platform() === 'darwin') {
      // macOS 平台
      command = 'open';
      args = [appPath];
    } else {
      // Linux 平台
      command = 'xdg-open';
      args = [appPath];
    }
    
    exec(`${command} ${args.map(arg => arg.includes(' ') ? `"${arg}"` : arg).join(' ')}`, (error, stdout, stderr) => {
      if (error) {
        console.error(`❌ 打开应用程序失败:`, error.message);
        return;
      }
      if (stderr) {
        console.warn(`⚠️ 应用程序警告:`, stderr);
      }
      console.log(`✅ 应用程序已成功打开`);
    });
  } catch (error) {
    console.error(`❌ 打开应用程序失败:`, error);
  }
}

// 打开网页地址
function openUrl(url) {
  console.log(`🌐 打开网页地址: ${url}`);
  
  try {
    let command = '';
    let args = [];
    
    // 验证 URL 格式
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      url = 'https://' + url; // 自动添加 HTTPS 协议
    }
    
    if (os.platform() === 'win32') {
      // Windows 平台
      command = 'cmd';
      args = ['/c', 'start', url];
    } else if (os.platform() === 'darwin') {
      // macOS 平台
      command = 'open';
      args = [url];
    } else {
      // Linux 平台
      command = 'xdg-open';
      args = [url];
    }
    
    exec(`${command} ${args.map(arg => arg.includes(' ') || arg.includes('"') ? `"${arg}"` : arg).join(' ')}`, (error, stdout, stderr) => {
      if (error) {
        console.error(`❌ 打开网页失败:`, error.message);
        return;
      }
      if (stderr) {
        console.warn(`⚠️ 网页打开警告:`, stderr);
      }
      console.log(`✅ 网页已成功打开: ${url}`);
    });
  } catch (error) {
    console.error(`❌ 打开网页失败:`, error);
  }
}

// 关机
function shutdownSystem() {
  console.log(`🛑 执行关机操作...`);
  
  try {
    let command = '';
    
    if (os.platform() === 'win32') {
      // Windows 平台
      command = 'shutdown /s /t 0';
    } else if (os.platform() === 'darwin') {
      // macOS 平台
      command = 'shutdown -h now';
    } else {
      // Linux 平台
      command = 'shutdown -h now';
    }
    
    exec(command, (error, stdout, stderr) => {
      if (error) {
        console.error(`❌ 关机操作失败:`, error.message);
        return;
      }
      console.log(`✅ 关机操作已执行`);
    });
  } catch (error) {
    console.error(`❌ 关机操作失败:`, error);
  }
}

// 重启
function restartSystem() {
  console.log(`🔄 执行重启操作...`);
  
  try {
    let command = '';
    
    if (os.platform() === 'win32') {
      // Windows 平台
      command = 'shutdown /r /t 0';
    } else if (os.platform() === 'darwin') {
      // macOS 平台
      command = 'shutdown -r now';
    } else {
      // Linux 平台
      command = 'shutdown -r now';
    }
    
    exec(command, (error, stdout, stderr) => {
      if (error) {
        console.error(`❌ 重启操作失败:`, error.message);
        return;
      }
      console.log(`✅ 重启操作已执行`);
    });
  } catch (error) {
    console.error(`❌ 重启操作失败:`, error);
  }
}

// Socket 连接事件

// 连接成功
socket.on('connect', async () => {
  console.log(`✅ 客户端已成功连接到服务器 (Socket ID: ${socket.id})`);
  
  // 获取并发送客户端信息
  try {
    const clientInfo = await getClientInfo();
    console.log(`📋 客户端信息:`, clientInfo);
    
    socket.emit('register', clientInfo);
    console.log(`📝 客户端信息已注册到服务器`);
    
    // 发送屏幕尺寸信息（使用PowerShell获取）
    try {
      const screenSizeOutput = execSync(`powershell -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width.ToString() + ',' + [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height.ToString()"`).toString().trim();
      const [width, height] = screenSizeOutput.split(',').map(Number);
      socket.emit('client-screen-size', { width, height });
      console.log(`📐 屏幕尺寸信息已发送: ${width}x${height}`);
    } catch (error) {
      // 如果获取失败，使用默认值
      socket.emit('client-screen-size', { width: 1920, height: 1080 });
      console.log(`📐 屏幕尺寸信息已发送: 1920x1080 (默认)`);
    }
  } catch (error) {
    console.error('❌ 注册客户端信息失败:', error);
  }
});

// 连接错误
socket.on('connect_error', (error) => {
  console.error(`❌ 连接到服务器失败:`, error.message);
});

// 重新连接
socket.on('reconnect', (attemptNumber) => {
  console.log(`🔄 重新连接到服务器 (第 ${attemptNumber} 次尝试)`);
});

// 重新连接错误
socket.on('reconnect_error', (error) => {
  console.error(`❌ 重新连接到服务器失败:`, error.message);
});

// 重新连接失败
socket.on('reconnect_failed', () => {
  console.error(`❌ 所有重新连接尝试均已失败，无法连接到服务器`);
});

// 接收指令
socket.on('command', (data) => {
  console.log(`📥 收到来自服务器的指令:`, data);
  
  const { command, appPath } = data;
  executeCommand(command, appPath);
});

// 接收Wake-on-LAN指令
socket.on('wol', (data) => {
  console.log(`📥 收到Wake-on-LAN指令:`, data);
  
  const { macAddress, broadcastAddress } = data;
  wakeOnLan(macAddress, broadcastAddress);
});

// Wake-on-LAN 功能
function wakeOnLan(macAddress, broadcastAddress) {
  if (!macAddress) {
    console.error('❌ Wake-on-LAN失败: MAC地址未提供');
    return;
  }
  
  const broadcast = broadcastAddress || '255.255.255.255';
  
  console.log(`🔔 正在发送Wake-on-LAN魔术包到 ${macAddress}...`);
  
  try {
    wol.wake(macAddress, { address: broadcast }, (error) => {
      if (error) {
        console.error(`❌ Wake-on-LAN发送失败:`, error.message);
      } else {
        console.log(`✅ Wake-on-LAN魔术包已成功发送到 ${macAddress}`);
      }
    });
  } catch (error) {
    console.error(`❌ Wake-on-LAN异常:`, error.message);
  }
}

// 断开连接
socket.on('disconnect', (reason) => {
  console.log(`🔌 客户端已断开连接: ${reason}`);
});

// 错误处理
socket.on('error', (error) => {
  console.error(`❌ 客户端发生错误:`, error);
});

// 优雅退出
process.on('SIGINT', () => {
  console.log(`\n👋 正在退出客户端...`);
  stopScreenShare();
  socket.disconnect();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log(`\n👋 正在退出客户端...`);
  stopScreenShare();
  socket.disconnect();
  process.exit(0);
});

console.log(`👋 客户端已启动，按 Ctrl+C 退出`);

// ==================== 屏幕共享功能 ====================

// 开始屏幕共享
function startScreenShare() {
  if (isScreenSharing) {
    console.log(`⚠️ 屏幕共享已经在运行中`);
    return;
  }
  
  console.log(`🎥 开始屏幕共享 (${SCREEN_SHARE_FPS} FPS)`);
  isScreenSharing = true;
  
  // 立即捕获一次屏幕
  captureAndSendScreen();
  
  // 设置定时捕获
  screenShareInterval = setInterval(() => {
    captureAndSendScreen();
  }, 1000 / SCREEN_SHARE_FPS);
}

// 停止屏幕共享
function stopScreenShare() {
  if (!isScreenSharing) {
    console.log(`⚠️ 屏幕共享未在运行`);
    return;
  }
  
  console.log(`⏹️ 停止屏幕共享`);
  isScreenSharing = false;
  
  if (screenShareInterval) {
    clearInterval(screenShareInterval);
    screenShareInterval = null;
  }
}

// 捕获屏幕并发送
async function captureAndSendScreen() {
  try {
    const imageBuffer = await screenshot();
    
    // 将图片转换为Base64
    const base64Image = imageBuffer.toString('base64');
    
    // 发送到服务器
    socket.emit('screen-frame', {
      image: base64Image,
      timestamp: Date.now()
    });
    
  } catch (error) {
    console.error(`❌ 屏幕捕获失败:`, error.message);
  }
}

// 监听屏幕共享控制指令
socket.on('screen-share-control', (data) => {
  console.log(`📥 收到屏幕共享控制指令:`, data);
  const { action } = data;
  
  if (action === 'start') {
    startScreenShare();
  } else if (action === 'stop') {
    stopScreenShare();
  }
  
  // 发送状态反馈
  socket.emit('screen-share-status', {
    isSharing: isScreenSharing
  });
});

// ==================== 远程控制功能 ====================

// 鼠标移动 - 使用FFI直接调用Windows API（快速）
function moveMouse(x, y) {
  if (user32) {
    // 使用FFI直接调用Windows API
    try {
      user32.SetCursorPos(x, y);
      console.log(`🖱️ 鼠标移动到: (${x}, ${y})`);
    } catch (error) {
      console.error(`❌ 鼠标移动失败:`, error.message);
    }
  } else {
    // PowerShell备用方案
    moveMousePowerShell(x, y);
  }
}

// PowerShell备用方案 - 鼠标移动
function moveMousePowerShell(x, y) {
  const fs = require('fs');
  const path = require('path');
  const tmpdir = require('os').tmpdir();
  
  const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class User32 {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);
}
"@
[User32]::SetCursorPos(${x}, ${y})
`;
  
  try {
    const tempPath = path.join(tmpdir, `mouse_${Date.now()}.ps1`);
    fs.writeFileSync(tempPath, psScript);
    execSync(`powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File "${tempPath}"`, { stdio: 'ignore' });
    setTimeout(() => { try { fs.unlinkSync(tempPath); } catch(e) {} }, 1000);
    console.log(`🖱️ 鼠标移动到: (${x}, ${y})`);
  } catch (error) {
    console.error(`❌ 鼠标移动失败:`, error.message);
  }
}

// 鼠标点击 - 使用FFI直接调用Windows API（快速）
function mouseClick(button = 'left', doubleClick = false) {
  if (user32) {
    // 使用FFI直接调用Windows API
    try {
      const buttonCode = button === 'right' ? 0x02 : 0x01; // 0x01=左键, 0x02=右键
      const clickCount = doubleClick ? 2 : 1;
      
      for (let i = 0; i < clickCount; i++) {
        user32.mouse_event(0x0002, 0, 0, buttonCode, 0); // MOUSEEVENTF_LEFTDOWN
        setTimeout(() => {}, 50); // 简短延迟
        user32.mouse_event(0x0004, 0, 0, buttonCode, 0); // MOUSEEVENTF_LEFTUP
        if (i < clickCount - 1) {
          setTimeout(() => {}, 200); // 双击间隔
        }
      }
      console.log(`🖱️ 鼠标点击: ${button}${doubleClick ? ' (双击)' : ''}`);
    } catch (error) {
      console.error(`❌ 鼠标点击失败:`, error.message);
    }
  } else {
    // PowerShell备用方案
    mouseClickPowerShell(button, doubleClick);
  }
}

// PowerShell备用方案 - 鼠标点击
function mouseClickPowerShell(button = 'left', doubleClick = false) {
  const fs = require('fs');
  const path = require('path');
  const tmpdir = require('os').tmpdir();
  const buttonCode = button === 'right' ? 0x02 : 0x01;
  const clickCount = doubleClick ? 2 : 1;
  
  const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class User32 {
    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint cButtons, IntPtr dwExtraInfo);
}
"@
for($i=1; $i -le ${clickCount}; $i++) {
    [User32]::mouse_event(0x0002, 0, 0, ${buttonCode}, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 50
    [User32]::mouse_event(0x0004, 0, 0, ${buttonCode}, [IntPtr]::Zero)
    if($i -lt ${clickCount}) { Start-Sleep -Milliseconds 200 }
}
`;
  
  try {
    const tempPath = path.join(tmpdir, `mouse_click_${Date.now()}.ps1`);
    fs.writeFileSync(tempPath, psScript);
    execSync(`powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File "${tempPath}"`, { stdio: 'ignore' });
    setTimeout(() => { try { fs.unlinkSync(tempPath); } catch(e) {} }, 1000);
    console.log(`🖱️ 鼠标点击: ${button}${doubleClick ? ' (双击)' : ''}`);
  } catch (error) {
    console.error(`❌ 鼠标点击失败:`, error.message);
  }
}

// 鼠标滚轮 - 使用FFI直接调用Windows API（快速）
function mouseScroll(x, y) {
  if (user32) {
    // 使用FFI直接调用Windows API
    try {
      user32.mouse_event(0x0800, 0, y * 120, 0, 0); // MOUSEEVENTF_WHEEL
      console.log(`🖱️ 鼠标滚轮: (${x}, ${y})`);
    } catch (error) {
      console.error(`❌ 鼠标滚轮失败:`, error.message);
    }
  } else {
    // PowerShell备用方案
    mouseScrollPowerShell(x, y);
  }
}

// PowerShell备用方案 - 鼠标滚轮
function mouseScrollPowerShell(x, y) {
  const fs = require('fs');
  const path = require('path');
  const tmpdir = require('os').tmpdir();
  
  const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class User32 {
    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint cButtons, IntPtr dwExtraInfo);
}
"@
[User32]::mouse_event(0x0800, 0, ${y * 120}, 0, [IntPtr]::Zero)
`;
  
  try {
    const tempPath = path.join(tmpdir, `mouse_scroll_${Date.now()}.ps1`);
    fs.writeFileSync(tempPath, psScript);
    execSync(`powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File "${tempPath}"`, { stdio: 'ignore' });
    setTimeout(() => { try { fs.unlinkSync(tempPath); } catch(e) {} }, 1000);
    console.log(`🖱️ 鼠标滚轮: (${x}, ${y})`);
  } catch (error) {
    console.error(`❌ 鼠标滚轮失败:`, error.message);
  }
}

// 使用PowerShell调用Windows API实现键盘输入
function typeText(text) {
  const fs = require('fs');
  const path = require('path');
  const tmpdir = require('os').tmpdir();
  
  // 转义特殊字符
  const escapedText = text.replace(/"/g, '`"').replace(/'/g, "`'").replace(/\n/g, '{ENTER}').replace(/\t/g, '{TAB}');
  
  // 创建PowerShell脚本文件
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait("${escapedText}")
`;
  
  try {
    // 写入临时PowerShell文件
    const tempPath = path.join(tmpdir, `keyboard_${Date.now()}.ps1`);
    fs.writeFileSync(tempPath, psScript);
    
    // 执行PowerShell脚本
    execSync(`powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File "${tempPath}"`, { stdio: 'ignore' });
    
    // 删除临时文件
    setTimeout(() => {
      try { fs.unlinkSync(tempPath); } catch(e) {}
    }, 1000);
    
    console.log(`⌨️ 输入文本: ${text}`);
  } catch (error) {
    console.error(`❌ 键盘输入失败:`, error.message);
  }
}

// 监听远程鼠标移动指令
socket.on('remote-mouse-move', (data) => {
  console.log(`📥 收到远程鼠标移动指令:`, data);
  const { x, y } = data;
  moveMouse(x, y);
});

// 监听远程鼠标点击指令
socket.on('remote-mouse-click', (data) => {
  console.log(`📥 收到远程鼠标点击指令:`, data);
  const { button, double } = data;
  mouseClick(button || 'left', double || false);
});

// 监听远程鼠标滚轮指令
socket.on('remote-mouse-scroll', (data) => {
  console.log(`📥 收到远程鼠标滚轮指令:`, data);
  const { x, y } = data;
  mouseScroll(x || 0, y || 0);
});

// 监听远程键盘输入指令
socket.on('remote-key-type', (data) => {
  console.log(`📥 收到远程键盘输入指令:`, data);
  const { text } = data;
  typeText(text);
});