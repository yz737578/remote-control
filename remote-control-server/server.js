const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const wol = require('wake_on_lan');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const app = express();

// JWT密钥配置
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-this-in-production';
const JWT_EXPIRES_IN = '24h';

// 客户端密钥（用于后台客户端服务连接）
const CLIENT_SECRET = process.env.CLIENT_SECRET || 'remote-control-client-secret';

// 用户存储（内存中，生产环境应使用数据库）
const users = new Map();

// 初始化默认管理员用户
const initDefaultUser = async () => {
  const defaultUsername = 'admin';
  const defaultPassword = 'admin123';
  
  if (!users.has(defaultUsername)) {
    const hashedPassword = await bcrypt.hash(defaultPassword, 10);
    users.set(defaultUsername, {
      username: defaultUsername,
      password: hashedPassword,
      role: 'admin',
      createdAt: new Date()
    });
    console.log('✅ 默认管理员用户已创建');
    console.log(`   用户名: ${defaultUsername}`);
    console.log(`   密码: ${defaultPassword}`);
    console.log('   ⚠️  请在首次登录后立即修改密码！');
  }
};

// 认证中间件
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ success: false, message: '未提供认证令牌' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: '无效的认证令牌' });
    }
    req.user = user;
    next();
  });
};

// 允许跨域
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 静态文件服务
app.use(express.static(path.join(__dirname, 'public')));

// 创建 HTTP 服务器
const server = http.createServer(app);

// 初始化 Socket.IO
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Socket.IO认证中间件
io.use((socket, next) => {
  const { token, clientSecret } = socket.handshake.auth;

  // 方式一：管理员面板连接（需要JWT令牌）
  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      socket.user = decoded;
      socket.isAdmin = true;
      return next();
    } catch (error) {
      return next(new Error('无效的认证令牌'));
    }
  }

  // 方式二：客户端服务连接（需要客户端密钥）
  if (clientSecret) {
    if (clientSecret === CLIENT_SECRET) {
      socket.isAdmin = false;
      return next();
    } else {
      return next(new Error('无效的客户端密钥'));
    }
  }

  return next(new Error('未提供认证令牌或客户端密钥'));
});

// 存储已连接的客户端
const connectedClients = new Map();

// 屏幕共享会话（存储正在进行屏幕共享的客户端）
const screenShareSessions = new Map();

// 当客户端连接时
io.on('connection', (socket) => {
  if (socket.isAdmin) {
    console.log(`✅ 管理员已连接: ${socket.user.username} (${socket.id})`);
    socket.join('admin');
  } else {
    console.log(`✅ 客户端已连接 (${socket.id})`);
  }

  // 监听客户端注册
  socket.on('register', (clientInfo) => {
    console.log(`客户端已注册: ${clientInfo.ipAddresses.join(', ')} (${socket.id})`);
    
    // 存储客户端信息
    connectedClients.set(socket.id, {
      ...clientInfo,
      socketId: socket.id,
      connectedAt: new Date(),
      user: socket.isAdmin ? socket.user.username : 'client'
    });

    // 向所有客户端广播更新的客户端列表
    io.emit('client-list-updated', Array.from(connectedClients.values()));
  });

  // 监听客户端屏幕尺寸信息
  socket.on('client-screen-size', (data) => {
    if (!socket.isAdmin) {
      console.log(`📐 客户端 ${socket.id} 屏幕尺寸: ${data.width}x${data.height}`);
      // 转发给所有管理员
      socket.to('admin').emit('client-screen-size', {
        clientId: socket.id,
        width: data.width,
        height: data.height
      });
    }
  });

  // 监听指令执行请求
  socket.on('execute-command', (data) => {
    console.log(`Received command execution request:`, data);
    
    const { targetIp, command, appPath } = data;
    
    // 找到目标客户端
    let targetClient = null;
    for (const [socketId, clientInfo] of connectedClients.entries()) {
      if (clientInfo.ipAddresses && clientInfo.ipAddresses.includes(targetIp)) {
        targetClient = { socketId, ...clientInfo };
        break;
      } else if (clientInfo.ipAddress === targetIp) {
        // 兼容旧版本客户端
        targetClient = { socketId, ...clientInfo };
        break;
      }
    }
    
    if (targetClient) {
      // 向目标客户端发送指令
      io.to(targetClient.socketId).emit('command', {
        command,
        appPath
      });
      
      console.log(`Command sent to ${targetIp}:`, { command, appPath });
      
      // 回复成功
      socket.emit('command-result', {
        success: true,
        message: `Command sent to ${targetIp}`,
        targetIp,
        command
      });
    } else {
      // 客户端未找到
      socket.emit('command-result', {
        success: false,
        message: `Client not found: ${targetIp}`,
        targetIp,
        command
      });
    }
  });

  // 监听批量指令执行请求
  socket.on('execute-batch-command', (data) => {
    console.log(`Received batch command execution request:`, data);
    
    const { targetIps, command, appPath } = data;
    const results = [];
    
    targetIps.forEach(targetIp => {
      // 找到目标客户端
      let targetClient = null;
      for (const [socketId, clientInfo] of connectedClients.entries()) {
        if (clientInfo.ipAddresses && clientInfo.ipAddresses.includes(targetIp)) {
          targetClient = { socketId, ...clientInfo };
          break;
        } else if (clientInfo.ipAddress === targetIp) {
          // 兼容旧版本客户端
          targetClient = { socketId, ...clientInfo };
          break;
        }
      }
      
      if (targetClient) {
        // 向目标客户端发送指令
        io.to(targetClient.socketId).emit('command', {
          command,
          appPath
        });
        
        console.log(`Batch command sent to ${targetIp}:`, { command, appPath });
        
        results.push({
          targetIp,
          success: true,
          message: `Command sent to ${targetIp}`
        });
      } else {
        results.push({
          targetIp,
          success: false,
          message: `Client not found: ${targetIp}`
        });
      }
    });
    
    // 回复批量执行结果
    socket.emit('batch-command-result', {
      results
    });
  });

  // 监听获取客户端列表请求
  socket.on('get-client-list', (callback) => {
    const clientList = Array.from(connectedClients.values());
    if (callback) {
      callback(clientList);
    } else {
      socket.emit('client-list', clientList);
    }
  });

  // 监听Wake-on-LAN请求（由客户端转发或直接由服务器发送）
  socket.on('wake-on-lan', (data) => {
    console.log(`Received Wake-on-LAN request:`, data);
    
    const { macAddress, broadcastAddress } = data;
    
    if (!macAddress) {
      socket.emit('wol-result', {
        success: false,
        message: 'MAC地址未提供'
      });
      return;
    }
    
    // 使用默认广播地址或自定义地址
    const broadcast = broadcastAddress || '255.255.255.255';
    
    try {
      wol.wake(macAddress, { address: broadcast }, (error) => {
        if (error) {
          console.error('❌ Wake-on-LAN发送失败:', error);
          socket.emit('wol-result', {
            success: false,
            message: `Wake-on-LAN发送失败: ${error.message}`,
            macAddress
          });
        } else {
          console.log(`✅ Wake-on-LAN魔术包已发送到: ${macAddress}`);
          socket.emit('wol-result', {
            success: true,
            message: `Wake-on-LAN魔术包已发送到 ${macAddress}`,
            macAddress
          });
        }
      });
    } catch (error) {
      console.error('❌ Wake-on-LAN异常:', error);
      socket.emit('wol-result', {
        success: false,
        message: `Wake-on-LAN异常: ${error.message}`,
        macAddress
      });
    }
  });

  // 监听批量Wake-on-LAN请求
  socket.on('wake-on-lan-batch', (data) => {
    console.log(`Received batch Wake-on-LAN request:`, data);
    
    const { macAddresses, broadcastAddress } = data;
    const results = [];
    
    const broadcast = broadcastAddress || '255.255.255.255';
    
    macAddresses.forEach((macAddress) => {
      try {
        wol.wake(macAddress, { address: broadcast }, (error) => {
          if (error) {
            console.error(`❌ Wake-on-LAN发送失败 (${macAddress}):`, error);
            results.push({
              macAddress,
              success: false,
              message: `发送失败: ${error.message}`
            });
          } else {
            console.log(`✅ Wake-on-LAN魔术包已发送到: ${macAddress}`);
            results.push({
              macAddress,
              success: true,
              message: `魔术包已发送`
            });
          }
        });
      } catch (error) {
        console.error(`❌ Wake-on-LAN异常 (${macAddress}):`, error);
        results.push({
          macAddress,
          success: false,
          message: `异常: ${error.message}`
        });
      }
    });
    
    // 延迟发送结果，等待所有魔术包发送完成
    setTimeout(() => {
      socket.emit('wol-batch-result', { results });
    }, 1000);
  });

  // 监听屏幕帧数据（客户端发送）
socket.on('screen-frame', (data) => {
  // 只有非管理员客户端才能发送屏幕帧
  if (!socket.isAdmin) {
    console.log(`🎥 收到客户端 ${socket.id} 的屏幕帧数据`);
    // 将屏幕帧转发给所有管理员客户端
    io.emit('screen-frame', {
      ...data,
      clientId: socket.id
    });
  }
});

  // 监听屏幕共享状态更新
  socket.on('screen-share-status', (data) => {
    if (!socket.isAdmin) {
      // 更新屏幕共享会话状态
      if (data.isSharing) {
        screenShareSessions.set(socket.id, {
          clientId: socket.id,
          startedAt: new Date()
        });
      } else {
        screenShareSessions.delete(socket.id);
      }
      
      // 广播屏幕共享会话列表
      io.emit('screen-share-sessions', Array.from(screenShareSessions.values()));
    }
  });

  // 监听管理员发起的屏幕共享控制
  socket.on('screen-share-control', (data) => {
    if (socket.isAdmin) {
      const { targetClientId, action } = data;
      
      // 转发控制指令给目标客户端
      io.to(targetClientId).emit('screen-share-control', { action });
      
      console.log(`🎥 屏幕共享控制指令已发送到客户端 ${targetClientId}: ${action}`);
    }
  });

  // ==================== 远程控制指令转发 ====================
  
  // 监听远程鼠标移动指令
  socket.on('remote-mouse-move', (data) => {
    console.log(`📥 收到远程鼠标移动指令 (管理员: ${socket.isAdmin}):`, data);
    if (socket.isAdmin) {
      const { targetClientId, x, y } = data;
      io.to(targetClientId).emit('remote-mouse-move', { x, y });
      console.log(`🖱️ 远程鼠标移动指令已发送到客户端 ${targetClientId}: (${x}, ${y})`);
    } else {
      console.log(`❌ 非管理员尝试发送远程控制指令`);
    }
  });

  // 监听远程鼠标点击指令
  socket.on('remote-mouse-click', (data) => {
    console.log(`📥 收到远程鼠标点击指令 (管理员: ${socket.isAdmin}):`, data);
    if (socket.isAdmin) {
      const { targetClientId, button, double } = data;
      io.to(targetClientId).emit('remote-mouse-click', { button, double });
      console.log(`🖱️ 远程鼠标点击指令已发送到客户端 ${targetClientId}: ${button || 'left'}${double ? ' (双击)' : ''}`);
    } else {
      console.log(`❌ 非管理员尝试发送远程控制指令`);
    }
  });

  // 监听远程鼠标滚轮指令
  socket.on('remote-mouse-scroll', (data) => {
    console.log(`📥 收到远程鼠标滚轮指令 (管理员: ${socket.isAdmin}):`, data);
    if (socket.isAdmin) {
      const { targetClientId, x, y } = data;
      io.to(targetClientId).emit('remote-mouse-scroll', { x, y });
      console.log(`🖱️ 远程鼠标滚轮指令已发送到客户端 ${targetClientId}: (${x || 0}, ${y || 0})`);
    } else {
      console.log(`❌ 非管理员尝试发送远程控制指令`);
    }
  });

  // 监听远程键盘按键指令
  socket.on('remote-key-press', (data) => {
    console.log(`📥 收到远程键盘按键指令 (管理员: ${socket.isAdmin}):`, data);
    if (socket.isAdmin) {
      const { targetClientId, key, modifiers } = data;
      io.to(targetClientId).emit('remote-key-press', { key, modifiers });
      console.log(`⌨️ 远程键盘按键指令已发送到客户端 ${targetClientId}: ${modifiers ? modifiers.join('+') + '+' : ''}${key}`);
    } else {
      console.log(`❌ 非管理员尝试发送远程控制指令`);
    }
  });

  // 监听远程键盘输入指令
  socket.on('remote-key-type', (data) => {
    console.log(`📥 收到远程键盘输入指令 (管理员: ${socket.isAdmin}):`, data);
    if (socket.isAdmin) {
      const { targetClientId, text } = data;
      io.to(targetClientId).emit('remote-key-type', { text });
      console.log(`⌨️ 远程键盘输入指令已发送到客户端 ${targetClientId}: ${text}`);
    }
  });

  // 当客户端断开连接时
  socket.on('disconnect', () => {
    if (socket.isAdmin) {
      console.log(`用户已断开连接: ${socket.user.username} (${socket.id})`);
    } else {
      console.log(`客户端已断开连接 (${socket.id})`);
      
      // 清理屏幕共享会话
      screenShareSessions.delete(socket.id);
      io.emit('screen-share-sessions', Array.from(screenShareSessions.values()));
    }
    
    // 从已连接客户端列表中移除
    connectedClients.delete(socket.id);
    
    // 向所有客户端广播更新的客户端列表
    io.emit('client-list-updated', Array.from(connectedClients.values()));
  });
  
  // 连接错误处理
  socket.on('connect_error', (error) => {
    console.error(`连接错误 (${socket.id}):`, error.message);
  });
});

// API 路由
// 主页路由
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// 登录路由
app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ 
        success: false, 
        message: '用户名和密码不能为空' 
      });
    }

    const user = users.get(username);
    if (!user) {
      return res.status(401).json({ 
        success: false, 
        message: '用户名或密码错误' 
      });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ 
        success: false, 
        message: '用户名或密码错误' 
      });
    }

    // 生成JWT令牌
    const token = jwt.sign(
      { username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    res.json({
      success: true,
      message: '登录成功',
      token,
      user: {
        username: user.username,
        role: user.role
      }
    });
  } catch (error) {
    console.error('登录错误:', error);
    res.status(500).json({ 
      success: false, 
      message: '服务器内部错误' 
    });
  }
});

// 验证令牌路由
app.get('/api/verify', authenticateToken, (req, res) => {
  res.json({
    success: true,
    user: {
      username: req.user.username,
      role: req.user.role
    }
  });
});

// 修改密码路由
app.post('/api/change-password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ 
        success: false, 
        message: '当前密码和新密码不能为空' 
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ 
        success: false, 
        message: '新密码长度至少为6位' 
      });
    }

    const user = users.get(req.user.username);
    if (!user) {
      return res.status(404).json({ 
        success: false, 
        message: '用户不存在' 
      });
    }

    const isPasswordValid = await bcrypt.compare(currentPassword, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ 
        success: false, 
        message: '当前密码错误' 
      });
    }

    // 更新密码
    user.password = await bcrypt.hash(newPassword, 10);
    users.set(req.user.username, user);

    res.json({
      success: true,
      message: '密码修改成功'
    });
  } catch (error) {
    console.error('修改密码错误:', error);
    res.status(500).json({ 
      success: false, 
      message: '服务器内部错误' 
    });
  }
});

// 获取客户端列表（需要认证）
app.get('/api/clients', authenticateToken, (req, res) => {
  const clientList = Array.from(connectedClients.values());
  res.json({ clients: clientList });
});

// 执行指令（需要认证）
app.post('/api/execute', authenticateToken, (req, res) => {
    const { targetIp, command, appPath } = req.body;
    
    // 找到目标客户端
    let targetClient = null;
    for (const [socketId, clientInfo] of connectedClients.entries()) {
      if (clientInfo.ipAddresses && clientInfo.ipAddresses.includes(targetIp)) {
        targetClient = { socketId, ...clientInfo };
        break;
      } else if (clientInfo.ipAddress === targetIp) {
        // 兼容旧版本客户端
        targetClient = { socketId, ...clientInfo };
        break;
      }
    }
  
  if (targetClient) {
    // 向目标客户端发送指令
    io.to(targetClient.socketId).emit('command', {
      command,
      appPath
    });
    
    res.json({
      success: true,
      message: `Command sent to ${targetIp}`,
      targetIp,
      command
    });
  } else {
    res.status(404).json({
      success: false,
      message: `Client not found: ${targetIp}`,
      targetIp,
      command
    });
  }
});

// 批量执行指令（需要认证）
app.post('/api/execute-batch', authenticateToken, (req, res) => {
  const { targetIps, command, appPath } = req.body;
  const results = [];
  
  targetIps.forEach(targetIp => {
    // 找到目标客户端
    let targetClient = null;
    for (const [socketId, clientInfo] of connectedClients.entries()) {
      if (clientInfo.ipAddresses && clientInfo.ipAddresses.includes(targetIp)) {
        targetClient = { socketId, ...clientInfo };
        break;
      } else if (clientInfo.ipAddress === targetIp) {
        // 兼容旧版本客户端
        targetClient = { socketId, ...clientInfo };
        break;
      }
    }
    
    if (targetClient) {
      // 向目标客户端发送指令
      io.to(targetClient.socketId).emit('command', {
        command,
        appPath
      });
      
      results.push({
        targetIp,
        success: true,
        message: `Command sent to ${targetIp}`
      });
    } else {
      results.push({
        targetIp,
        success: false,
        message: `Client not found: ${targetIp}`
      });
    }
  });
  
  res.json({
    results
  });
});

// Wake-on-LAN API（需要认证）
app.post('/api/wol', authenticateToken, (req, res) => {
  const { macAddress, broadcastAddress } = req.body;
  
  if (!macAddress) {
    return res.status(400).json({
      success: false,
      message: 'MAC地址未提供'
    });
  }
  
  const broadcast = broadcastAddress || '255.255.255.255';
  
  try {
    wol.wake(macAddress, { address: broadcast }, (error) => {
      if (error) {
        console.error('❌ Wake-on-LAN API发送失败:', error);
        res.json({
          success: false,
          message: `Wake-on-LAN发送失败: ${error.message}`,
          macAddress
        });
      } else {
        console.log(`✅ Wake-on-LAN API魔术包已发送到: ${macAddress}`);
        res.json({
          success: true,
          message: `Wake-on-LAN魔术包已发送到 ${macAddress}`,
          macAddress
        });
      }
    });
  } catch (error) {
    console.error('❌ Wake-on-LAN API异常:', error);
    res.status(500).json({
      success: false,
      message: `Wake-on-LAN异常: ${error.message}`,
      macAddress
    });
  }
});

// 批量Wake-on-LAN API（需要认证）
app.post('/api/wol-batch', authenticateToken, (req, res) => {
  const { macAddresses, broadcastAddress } = req.body;
  
  if (!macAddresses || !Array.isArray(macAddresses)) {
    return res.status(400).json({
      success: false,
      message: 'MAC地址列表未提供或格式错误'
    });
  }
  
  const broadcast = broadcastAddress || '255.255.255.255';
  const results = [];
  
  macAddresses.forEach((macAddress) => {
    try {
      wol.wake(macAddress, { address: broadcast }, (error) => {
        if (error) {
          console.error(`❌ Wake-on-LAN批量发送失败 (${macAddress}):`, error);
          results.push({
            macAddress,
            success: false,
            message: `发送失败: ${error.message}`
          });
        } else {
          console.log(`✅ Wake-on-LAN批量魔术包已发送到: ${macAddress}`);
          results.push({
            macAddress,
            success: true,
            message: `魔术包已发送`
          });
        }
      });
    } catch (error) {
      console.error(`❌ Wake-on-LAN批量异常 (${macAddress}):`, error);
      results.push({
        macAddress,
        success: false,
        message: `异常: ${error.message}`
      });
    }
  });
  
  // 延迟响应，等待所有魔术包发送完成
  setTimeout(() => {
    res.json({ results });
  }, 1000);
});

const PORT = process.env.PORT || 3000;

// 启动服务器
const startServer = async () => {
  try {
    // 初始化默认用户
    await initDefaultUser();
    
    server.listen(PORT, () => {
      console.log(`🚀 Remote Control Server is running on port ${PORT}`);
      console.log(`📱 Control panel: http://localhost:${PORT}`);
      console.log(`🔒 认证系统已启用`);
    });
  } catch (error) {
    console.error('服务器启动失败:', error);
    process.exit(1);
  }
};

startServer();