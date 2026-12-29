import { Outlet } from 'react-router';
import { AppSidebar } from '@/renderer/src/components/SideBar/app-sidebar';
import { SidebarInset, SidebarProvider } from '@renderer/components/ui/sidebar';
import { AccountProvider } from '@renderer/orpaynter/account';

export function MainLayout() {
  return (
    <AccountProvider>
      <SidebarProvider
        style={{ '--sidebar-width-icon': '72px' }}
        className="flex h-screen w-full bg-white"
      >
        <AppSidebar />
        <SidebarInset className="flex-1">
          <Outlet />
        </SidebarInset>
      </SidebarProvider>
    </AccountProvider>
  );
}
