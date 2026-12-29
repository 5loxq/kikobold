import { useCallback, useEffect, useRef, useState } from 'react';
import { Chat, ChatMetadata, Message, MessageStats, UseChatReturn } from '../types';
import * as ChatStorage from '../services/storage/ChatStorage';
import { error as logError } from '../services/logging';


export const useChat = (): UseChatReturn => {
  const [chat, setChat] = useState<Chat | null>(null);
  // Metadata only (no messages): the sidebar/data page never renders
  // message content, and materializing every message of every chat here
  // dominated memory and startup time with long histories.
  const [chats, setChats] = useState<ChatMetadata[]>([]);
  const [loading, setLoading] = useState(false);

  // Always-current chat reference. Async flows (e.g. send message -> stream
  // response -> save response) must not rely on the `chat` state captured at
  // call time, otherwise the second write overwrites the first message.
  const chatRef = useRef<Chat | null>(null);
  useEffect(() => {
    chatRef.current = chat;
  }, [chat]);

  const loadChats = useCallback(async () => {
    try {
      const allChats = await ChatStorage.getChatMetadatas();
      if (Array.isArray(allChats)) {
        setChats(allChats);
      }
    } catch (error) {
      logError('Failed to load chats:', error instanceof Error ? error : new Error(String(error)));
    }
  }, []);

  useEffect(() => {
    const initDB = async (): Promise<void> => {
      try {
        await ChatStorage.initChatDB();
        await loadChats();
      } catch (error) {
        logError('Failed to initialize chat database:', error instanceof Error ? error : new Error(String(error)));
      }
    };
    initDB();
  }, [loadChats]);

  const loadChat = useCallback(async (id: string) => {
    try {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new Error('Invalid chat ID');
      }

      setLoading(true);
      const loadedChat = await ChatStorage.getChat(id);
      // A null result means the chat was deleted (or is corrupt): clear the
      // state instead of keeping the previously loaded chat on screen.
      setChat(loadedChat);
    } catch (error) {
      logError('Failed to load chat:', error instanceof Error ? error : new Error(String(error)));
    } finally {
      setLoading(false);
    }
  }, []);

  const addMessage = useCallback(async (role: 'user' | 'assistant', content: string, chatId?: string, stats?: MessageStats) => {
    try {
      const currentChat = chatRef.current;
      // The message belongs to the chat the user was in when the send
      // started. `chatId` pins it: if the user switches chats while a
      // response is streaming, the answer must still land in the original
      // chat, not in whatever chat is active when the stream finishes.
      const targetId = chatId ?? currentChat?.id;
      if (!targetId) {
        throw new Error('No active chat');
      }

      if (role !== 'user' && role !== 'assistant') {
        throw new Error('Invalid message role');
      }

      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new Error('Message content must be a non-empty string');
      }

      const newMessage: Message = {
        id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
        role,
        content,
        timestamp: Date.now(),
        // Generation statistics (assistant answers since v4.3.44); extra
        // fields survive the IndexedDB round-trip, older messages simply
        // have none.
        ...(stats ? { stats } : {}),
      };

      // Append atomically in ONE IndexedDB transaction and use the chat the
      // transaction returns. Building the array from chatRef/getChat first
      // and overwriting with updateChatMessages raced: two overlapping calls
      // (double-send, user message + streamed response) both saw the same
      // base and the second put silently dropped the first message.
      const updatedChat: Chat = await ChatStorage.appendMessages(targetId, [newMessage]);
      // Keep the ref in sync immediately so consecutive calls within one
      // async flow (user message + streamed response) both see all messages.
      if (currentChat?.id === targetId) {
        chatRef.current = updatedChat;
        setChat(updatedChat);
      }

      // Patch the chat list locally instead of re-reading every chat from
      // IndexedDB on every single message. The list stores metadata only -
      // project the updated chat down to it.
      const { messages: savedMessages, ...savedMeta } = updatedChat;
      const updatedMeta: ChatMetadata = { ...savedMeta, messageCount: savedMessages.length };
      setChats(prev => {
        const next = prev.map(c => (c.id === updatedMeta.id ? updatedMeta : c));
        return next.sort((a, b) => b.updatedAt - a.updatedAt);
      });
    } catch (error) {
      logError('Failed to add message:', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }, []);

  const deleteChat = useCallback(async (id: string) => {
    try {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new Error('Invalid chat ID');
      }

      await ChatStorage.deleteChat(id);
      if (chat?.id === id) {
        setChat(null);
      }
      await loadChats();
    } catch (error) {
      logError('Failed to delete chat:', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }, [chat, loadChats]);

  const renameChat = useCallback(async (id: string, newTitle: string) => {
    try {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new Error('Invalid chat ID');
      }

      if (typeof newTitle !== 'string' || newTitle.trim().length === 0) {
        throw new Error('Title must be a non-empty string');
      }

      // Single-transaction update (see updateChatMetadata): a get/put pair
      // across two transactions could lose messages written in between.
      await ChatStorage.updateChatMetadata(id, { title: newTitle });
      if (chat?.id === id) {
        const refreshed = await ChatStorage.getChat(id);
        if (refreshed) {
          setChat(refreshed);
        }
      }
      await loadChats();
    } catch (error) {
      logError('Failed to rename chat:', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }, [chat, loadChats]);

  const createNewChat = useCallback(async (profileId: string, title?: string) => {
    try {
      if (typeof profileId !== 'string' || profileId.trim().length === 0) {
        throw new Error('Invalid profile ID');
      }

      const newChat = ChatStorage.createChat(profileId, title);
      await ChatStorage.saveChat(newChat);
      setChat(newChat);
      await loadChats();
      return newChat;
    } catch (error) {
      logError('Failed to create new chat:', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }, [loadChats]);

  const moveChatToFolder = useCallback(async (id: string, folderId: string | null) => {
    try {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new Error('Invalid chat ID');
      }

      // Single-transaction update (see updateChatMetadata): a get/put pair
      // across two transactions could lose messages written in between.
      await ChatStorage.updateChatMetadata(id, { folderId });
      if (chat?.id === id) {
        const refreshed = await ChatStorage.getChat(id);
        if (refreshed) {
          setChat(refreshed);
        }
      }
      await loadChats();
    } catch (error) {
      logError('Failed to move chat to folder:', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }, [chat, loadChats]);

  // Pin/unpin a single message (assistant quick access, v4.3.49). Like
  // renameChat: single-transaction storage update, then refresh the open
  // chat and the chat list (the pin bumps updatedAt).
  const toggleMessagePin = useCallback(async (id: string, messageId: string, pinned: boolean) => {
    try {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new Error('Invalid chat ID');
      }

      await ChatStorage.setMessagePinned(id, messageId, pinned);
      if (chat?.id === id) {
        const refreshed = await ChatStorage.getChat(id);
        if (refreshed) {
          setChat(refreshed);
        }
      }
      await loadChats();
    } catch (error) {
      logError('Failed to toggle message pin:', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }, [chat, loadChats]);

  // Pick (null = remove) the assistant role of a chat (v4.3.55). Like
  // moveChatToFolder: single-transaction metadata update, then refresh.
  const setChatRole = useCallback(async (id: string, roleId: string | null) => {
    try {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new Error('Invalid chat ID');
      }

      await ChatStorage.updateChatMetadata(id, { roleId });
      if (chat?.id === id) {
        const refreshed = await ChatStorage.getChat(id);
        if (refreshed) {
          setChat(refreshed);
        }
      }
      await loadChats();
    } catch (error) {
      logError('Failed to set chat role:', error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }, [chat, loadChats]);

  return {
    chat,
    chats,
    loading,
    loadChats,
    loadChat,
    addMessage,
    deleteChat,
    renameChat,
    createNewChat,
    moveChatToFolder,
    toggleMessagePin,
    setChatRole,
  };
};