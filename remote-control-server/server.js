const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const wol = require('wake_on_lan');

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

// Wake-on-LAN API
app.post('/api/wol', (req, res) => {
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

// 批量Wake-on-LAN API
app.post('/api/wol-batch', (req, res) => {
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

server.listen(PORT, () => {
  console.log(`Remote Control Server is running on port ${PORT}`);
  console.log(`Control panel: http://localhost:${PORT}`);
});