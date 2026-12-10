import java.nio.file.*;
import jdk.internal.org.objectweb.asm.*;
public class Patch implements Opcodes {
 public static void main(String[] args) throws Exception {
  byte[] in=Files.readAllBytes(Path.of(args[0])); int selected=Integer.parseInt(args[2]);
  ClassReader cr=new ClassReader(in); ClassWriter cw=new ClassWriter(cr, ClassWriter.COMPUTE_MAXS);
  int[] counts={0,0};
  cr.accept(new ClassVisitor(ASM7,cw){
   public MethodVisitor visitMethod(int access,String name,String desc,String sig,String[] ex){
    MethodVisitor out=super.visitMethod(access,name,desc,sig,ex);
    if(name.equals("e") && desc.equals("(I)V")) return new MethodVisitor(ASM7,out){
     int hits=0; int previous=-1;
     @Override public void visitInsn(int op){super.visitInsn(op);previous=op;}
     @Override public void visitMethodInsn(int op,String owner,String n,String d,boolean itf){
      super.visitMethodInsn(op,owner,n,d,itf);
      // c(4) during initial resource loading: fourth such call in e(int).
      if(owner.equals("DCHead") && n.equals("c") && d.equals("(I)V") && previous==ICONST_4 && ++hits==4){
       counts[0]++;
       super.visitInsn(ICONST_4);super.visitFieldInsn(PUTSTATIC,"DCHead","s","I");
       super.visitInsn(ICONST_0);super.visitFieldInsn(PUTSTATIC,"DCHead","h","I");
       super.visitIntInsn(BIPUSH,selected);super.visitFieldInsn(PUTSTATIC,"DCHead","i","I");
       super.visitVarInsn(ALOAD,0);super.visitIntInsn(BIPUSH,7);super.visitMethodInsn(INVOKEVIRTUAL,"DCHead","c","(I)V",false);
      }
      previous=-1;
     }
    };
    if(name.equals("e") && desc.equals("()V")) return new MethodVisitor(ASM7,out){
     int hits=0;
     @Override public void visitMethodInsn(int op,String owner,String n,String d,boolean itf){
      super.visitMethodInsn(op,owner,n,d,itf);
      if(owner.equals("DCHead") && n.equals("c") && d.equals("(I)V") && hits==3){
       if(++dispatch==2){super.visitVarInsn(ALOAD,0);super.visitIntInsn(BIPUSH,7);super.visitInsn(ICONST_3);super.visitMethodInsn(INVOKEVIRTUAL,"DCHead","b","(II)V",false);}
      }
     }
     int dispatch=0;
     @Override public void visitFieldInsn(int op,String owner,String n,String d){
      // At final language dispatch, replace p with English (resource l1_0).
      if(op==GETFIELD && owner.equals("DCHead") && n.equals("p") && d.equals("I") && ++hits==3){
       counts[1]++;
       super.visitInsn(DUP);super.visitInsn(ICONST_1);super.visitFieldInsn(PUTFIELD,"DCHead","p","I");
       super.visitInsn(ICONST_1);super.visitMethodInsn(INVOKESTATIC,"f","b","(I)V",false);
      }
      super.visitFieldInsn(op,owner,n,d);
     }
    };
    return out;
   }
  },ClassReader.SKIP_FRAMES);
  if(counts[0]!=1||counts[1]!=1)throw new RuntimeException(java.util.Arrays.toString(counts));
  Files.write(Path.of(args[1]),cw.toByteArray());
 }
}
