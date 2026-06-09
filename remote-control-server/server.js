const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();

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
const io = new Server(server);

// 存储已连接的客户端
const connectedClients = new Map();

// 当客户端连接时
io.on('connection', (socket) => {
  console.log(`Client connected: ${socket.id}`);

  // 监听客户端注册
  socket.on('register', (clientInfo) => {
    console.log(`Client registered: ${clientInfo.ipAddresses.join(', ')} (${socket.id})`);
    
    // 存储客户端信息
    connectedClients.set(socket.id, {
      ...clientInfo,
      socketId: socket.id,
      connectedAt: new Date()
    });

    // 向所有客户端广播更新的客户端列表
    io.emit('client-list-updated', Array.from(connectedClients.values()));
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

  // 当客户端断开连接时
  socket.on('disconnect', () => {
    console.log(`Client disconnected: ${socket.id}`);
    
    // 从已连接客户端列表中移除
    connectedClients.delete(socket.id);
    
    // 向所有客户端广播更新的客户端列表
    io.emit('client-list-updated', Array.from(connectedClients.values()));
  });
});

// API 路由
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/api/clients', (req, res) => {
  const clientList = Array.from(connectedClients.values());
  res.json({ clients: clientList });
});

app.post('/api/execute', (req, res) => {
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

app.post('/api/execute-batch', (req, res) => {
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

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log(`Remote Control Server is running on port ${PORT}`);
  console.log(`Control panel: http://localhost:${PORT}`);
});