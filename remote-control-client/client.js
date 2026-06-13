const { io } = require('socket.io-client');
const si = require('systeminformation');
const { exec } = require('child_process');
const os = require('os');
const wol = require('wake_on_lan');
const screenshot = require('screenshot-desktop');
const robot = require('robotjs');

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
    
    // 发送屏幕尺寸信息
    const screenSize = robot.getScreenSize();
    socket.emit('client-screen-size', {
      width: screenSize.width,
      height: screenSize.height
    });
    console.log(`📐 屏幕尺寸信息已发送: ${screenSize.width}x${screenSize.height}`);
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

// 监听远程鼠标移动指令
socket.on('remote-mouse-move', (data) => {
  try {
    const { x, y } = data;
    robot.moveMouse(x, y);
    console.log(`🖱️ 鼠标移动到: (${x}, ${y})`);
  } catch (error) {
    console.error(`❌ 鼠标移动失败:`, error.message);
  }
});

// 监听远程鼠标点击指令
socket.on('remote-mouse-click', (data) => {
  try {
    const { button, double } = data;
    robot.mouseClick(button || 'left', double || false);
    console.log(`🖱️ 鼠标点击: ${button || 'left'}${double ? ' (双击)' : ''}`);
  } catch (error) {
    console.error(`❌ 鼠标点击失败:`, error.message);
  }
});

// 监听远程鼠标滚轮指令
socket.on('remote-mouse-scroll', (data) => {
  try {
    const { x, y } = data;
    robot.scrollMouse(x || 0, y || 0);
    console.log(`🖱️ 鼠标滚轮: (${x || 0}, ${y || 0})`);
  } catch (error) {
    console.error(`❌ 鼠标滚轮失败:`, error.message);
  }
});

// 监听远程键盘按键指令
socket.on('remote-key-press', (data) => {
  try {
    const { key, modifiers } = data;
    if (modifiers && modifiers.length > 0) {
      // 按住修饰键
      modifiers.forEach(modifier => {
        robot.keyToggle(modifier, 'down');
      });
      // 按下目标键
      robot.keyTap(key);
      // 释放修饰键
      modifiers.forEach(modifier => {
        robot.keyToggle(modifier, 'up');
      });
      console.log(`⌨️ 按键组合: ${modifiers.join('+')} + ${key}`);
    } else {
      robot.keyTap(key);
      console.log(`⌨️ 按键: ${key}`);
    }
  } catch (error) {
    console.error(`❌ 键盘按键失败:`, error.message);
  }
});

// 监听远程键盘输入指令
socket.on('remote-key-type', (data) => {
  try {
    const { text } = data;
    robot.typeString(text);
    console.log(`⌨️ 输入文本: ${text}`);
  } catch (error) {
    console.error(`❌ 键盘输入失败:`, error.message);
  }
});